<?php

namespace Espo\Modules\Iou\Classes\ConsoleCommands;

use DateTimeImmutable;
use DateTimeZone;
use Espo\Core\Console\Command;
use Espo\Core\Console\Command\Params;
use Espo\Core\Console\IO;
use Espo\Core\ORM\Repository\Option\SaveOption;
use Espo\Core\Utils\File\Manager as FileManager;
use Espo\Core\Utils\Json;
use Espo\Entities\EmailAddress;
use Espo\Entities\Note;
use Espo\ORM\EntityManager;
use Espo\ORM\Query\DeleteBuilder;
use Espo\ORM\Query\SelectBuilder;

/**
 * Loads or removes the invented organisations, contacts, activities, tasks and messages of
 * Resources/data/mock.json:
 *
 *   bin/command iou-mock-data load
 *   bin/command iou-mock-data remove
 *
 * Every mock record has an id that starts with "mock-", so "remove" takes away
 * exactly these and nothing a user made. Dates in the file are days from today.
 */
class MockData implements Command
{
    private const FILE = 'custom/Espo/Modules/Iou/Resources/data/mock.json';
    private const PREFIX = 'mock-';

    /**
     * In the order to load them: an activity refers to its organisation and contacts. The
     * notes are messages to everyone: a user who follows no record yet sees only those
     * in the Stream.
     */
    private const ENTITY_TYPES = ['Account', 'Contact', 'Meeting', 'Call', 'Task', 'Note'];

    /** What EspoCRM keeps beside a record, with the column that holds the record's id. */
    private const TRACES = [
        'AccountContact' => ['accountId', 'contactId'],
        'ContactMeeting' => ['meetingId', 'contactId'],
        'CallContact' => ['callId', 'contactId'],
        'EntityEmailAddress' => ['entityId'],
        'EntityPhoneNumber' => ['entityId'],
        'EntityTeam' => ['entityId'],
        'EntityUser' => ['entityId'],
        'Note' => ['parentId', 'relatedId'],
        'Notification' => ['relatedId', 'relatedParentId'],
        'StreamSubscription' => ['entityId'],
        'ArrayValue' => ['entityId'],
    ];

    public function __construct(
        private EntityManager $entityManager,
        private FileManager $fileManager,
    ) {}

    public function run(Params $params, IO $io): void
    {
        $action = $params->getArgument(0);

        if ($action === 'load') {
            $this->load($io);

            return;
        }

        if ($action === 'remove') {
            $this->remove($io);

            return;
        }

        $io->writeLine("Usage: iou-mock-data load|remove");
        $io->setExitStatus(1);
    }

    private function load(IO $io): void
    {
        $data = $this->read();

        // Start clean, so that a second load neither fails nor leaves old dates.
        $this->deleteAll();

        $this->entityManager->getTransactionManager()->run(function () use ($data, $io) {
            foreach (self::ENTITY_TYPES as $entityType) {
                foreach ($data[$entityType] as $item) {
                    $entity = $this->entityManager->getNewEntity($entityType);
                    $entity->setMultiple($this->withDates($item));

                    $this->entityManager->saveEntity($entity, [
                        SaveOption::NO_STREAM => true,
                        SaveOption::NO_NOTIFICATIONS => true,
                        // The hooks of a note would notify every user, whatever the options say.
                        SaveOption::SKIP_HOOKS => $entityType === Note::ENTITY_TYPE,
                        // Keeps the date of a message; otherwise all are from now.
                        SaveOption::IMPORT => $entityType === Note::ENTITY_TYPE,
                    ]);
                }

                $io->writeLine("iou-mock-data: added " . count($data[$entityType]) . " x $entityType");
            }
        });
    }

    private function remove(IO $io): void
    {
        foreach ($this->deleteAll() as $entityType => $count) {
            $io->writeLine("iou-mock-data: removed $count x $entityType");
        }
    }

    /**
     * @return array<string, int>
     */
    private function deleteAll(): array
    {
        return $this->entityManager->getTransactionManager()->run(function () {
            foreach (self::TRACES as $entityType => $columns) {
                foreach ($columns as $column) {
                    $this->delete($entityType, $column);
                }
            }

            $counts = [];

            foreach (array_reverse(self::ENTITY_TYPES) as $entityType) {
                $counts[$entityType] = $this->delete($entityType, 'id');
            }

            $this->deleteUnusedEmailAddresses();

            return $counts;
        });
    }

    private function delete(string $entityType, string $column): int
    {
        $query = DeleteBuilder::create()
            ->from($entityType)
            ->where([$column . '*' => self::PREFIX . '%'])
            ->build();

        return $this->entityManager->getQueryExecutor()->execute($query)->rowCount();
    }

    /**
     * EspoCRM keeps an address apart from the records that have it. The invented ones
     * go too, unless a user gave one to a record of their own.
     */
    private function deleteUnusedEmailAddresses(): void
    {
        $data = $this->read();
        $addresses = array_column(array_merge($data['Account'], $data['Contact']), 'emailAddress');

        $query = DeleteBuilder::create()
            ->from(EmailAddress::ENTITY_TYPE)
            ->where([
                'lower' => array_map(strtolower(...), $addresses),
                'id!=s' => SelectBuilder::create()
                    ->select('emailAddressId')
                    ->from('EntityEmailAddress')
                    ->build(),
            ])
            ->build();

        $this->entityManager->getQueryExecutor()->execute($query);
    }

    /**
     * @return array<string, array<int, array<string, mixed>>>
     */
    private function read(): array
    {
        return Json::decode($this->fileManager->getContents(self::FILE), true);
    }

    /**
     * "+3" becomes the date three days from today, "+3 10:30" that time in Amsterdam
     * as EspoCRM stores it, in UTC.
     *
     * @param array<string, mixed> $item
     * @return array<string, mixed>
     */
    private function withDates(array $item): array
    {
        foreach ($item as $name => $value) {
            if (!is_string($value) || !preg_match('/^([+-]\d+)(?: (\d\d:\d\d))?$/', $value, $match)) {
                continue;
            }

            $date = new DateTimeImmutable('today', new DateTimeZone('Europe/Amsterdam'));
            $date = $date->modify($match[1] . ' days');

            $item[$name] = isset($match[2]) ?
                $date->modify($match[2])->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s') :
                $date->format('Y-m-d');
        }

        return $item;
    }
}
