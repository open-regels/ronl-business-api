<?php

namespace Espo\Modules\Iou\Classes\ConsoleCommands;

use Espo\Core\Authentication\Oidc\Login;
use Espo\Core\Console\Command;
use Espo\Core\Console\Command\Params;
use Espo\Core\Console\IO;
use Espo\Core\DataManager;
use Espo\Core\Utils\Config;
use Espo\Core\Utils\Config\ConfigWriter;
use Espo\Entities\Role;
use Espo\Entities\Team;
use Espo\Modules\Iou\Classes\Client\MainPage;
use Espo\ORM\EntityManager;
use RuntimeException;

/**
 * Makes the CRM ready for use without a manual step. start.sh runs it on every
 * start of crm-web, before the web server answers.
 *
 *   on every start   the address and the Keycloak sign-in, from the environment;
 *                    the theme Iou and the texts of the link preview
 *   when missing     the teams "CRM users" and "CRM managers" and their roles
 *   once             menus, dashboard, formats and session length; in a CRM of before
 *                    the theme also the tab "Home" and the two dashlets replaced
 *
 * What an administrator changes afterwards in a role, a menu or a format stays.
 */
class Setup implements Command
{
    private const DONE_PARAM = 'iouCrmSetupDone';
    private const LOOK_DONE_PARAM = 'iouCrmLookDone';
    private const ROLE_CLAIM = 'crm_roles';

    private const USERS = 'iou-crm-users';
    private const MANAGERS = 'iou-crm-managers';

    private const DESCRIPTION =
        'Relatiebeheer in de ronl. werkomgeving: organisaties, contacten, afspraken en opvolging op één plek.';

    private const TABS = ['Account', 'Contact', 'Meeting', 'Call', 'Task', 'Calendar'];

    /** The records of the CRM. */
    private const RECORDS = ['Account', 'Contact', 'Meeting', 'Call', 'Task'];

    /** The parts of EspoCRM that IOU does not use: no access for either role. */
    private const UNUSED = [
        'Lead', 'Opportunity', 'Case', 'Campaign', 'TargetList', 'TargetListCategory',
        'Document', 'DocumentFolder', 'KnowledgeBaseArticle', 'KnowledgeBaseCategory',
        'Email', 'EmailAccountScope', 'EmailTemplate', 'EmailTemplateCategory',
        'ExternalAccount', 'Template', 'Webhook', 'OpenApi', 'WorkingTimeCalendar', 'Currency',
    ];

    public function __construct(
        private Config $config,
        private ConfigWriter $configWriter,
        private EntityManager $entityManager,
        private DataManager $dataManager,
        private MainPage $mainPage,
    ) {}

    public function run(Params $params, IO $io): void
    {
        $this->writeSignIn();
        $this->writeLook();

        if (!$this->config->get(self::DONE_PARAM)) {
            $this->writeDefaults();

            $io->writeLine("iou-setup: wrote the menus, the dashboard and the formats");
        }

        $this->configWriter->save();

        $this->createTeam(self::USERS, 'CRM users', $this->userRole(), $io);
        $this->createTeam(self::MANAGERS, 'CRM managers', $this->managerRole(), $io);

        $this->dataManager->clearCache();

        $io->writeLine("iou-setup: ready, sign-in through " . $this->env('CRM_KEYCLOAK_URL'));
    }

    private function writeSignIn(): void
    {
        $clientId = 'crm';
        $path = '/realms/' . rawurlencode($this->env('CRM_KEYCLOAK_REALM')) . '/protocol/openid-connect';
        $endpoints = $this->env('CRM_KEYCLOAK_URL') . $path;
        $serverEndpoints = $this->keycloakUrlForServer() . $path;
        $authorization = $endpoints . '/auth';
        $idpHint = getenv('CRM_IDP_HINT') ?: null;

        if ($idpHint) {
            // EspoCRM's own sign-in page (?local) appends "?client_id=..." to this
            // address whatever it holds. The last parameter here, which Keycloak
            // ignores, takes up that first pair, so client_id is given here as well.
            $authorization .= '?' . http_build_query([
                'client_id' => $clientId,
                'kc_idp_hint' => $idpHint,
            ]) . '&_=';
        }

        $this->configWriter->setMultiple([
            'siteUrl' => $this->env('CRM_URL'),
            // Where a user goes after signing out.
            'iouCrmHomeUrl' => getenv('CRM_HOME_URL') ?: $this->env('CRM_URL'),
            'authenticationMethod' => Login::NAME,
            'oidcClientId' => $clientId,
            'oidcClientSecret' => $this->env('CRM_OIDC_CLIENT_SECRET'),
            'oidcAuthorizationEndpoint' => $authorization,
            'oidcTokenEndpoint' => $serverEndpoints . '/token',
            'oidcJwksEndpoint' => $serverEndpoints . '/certs',
            // Without parameters; the module's class EndSession adds them.
            'oidcLogoutUrl' => $endpoints . '/logout',
            'oidcJwtSignatureAlgorithmList' => ['RS256'],
            // The client's own mappers deliver every claim; no scope but openid.
            'oidcScopes' => [],
            // Keycloak shows a consent screen for "consent", EspoCRM's default.
            'oidcAuthorizationPrompt' => 'select_account',
            'oidcAuthorizationPkce' => true,
            // Never changes and is never given out again, unlike a user name. It is
            // also the only name in the token Keycloak sends when a user signs out.
            'oidcUsernameClaim' => 'sub',
            'oidcCreateUser' => true,
            'oidcSync' => true,
            'oidcSyncTeams' => true,
            'oidcGroupClaim' => self::ROLE_CLAIM,
            'oidcTeamsIds' => [self::USERS, self::MANAGERS],
            'oidcTeamsNames' => (object) [
                self::USERS => 'CRM users',
                self::MANAGERS => 'CRM managers',
            ],
            'oidcTeamsColumns' => (object) [
                self::USERS => (object) ['group' => 'crm-user'],
                self::MANAGERS => (object) ['group' => 'crm-admin'],
            ],
            // A password works for the local administrator only.
            'oidcFallback' => true,
            'oidcAllowRegularUserFallback' => false,
            'oidcAllowAdminUser' => false,
        ]);
    }

    /**
     * On every start, so that a CRM that already runs gets it with an update. Users
     * cannot pick another theme: the CRM has to look like the other boards.
     */
    private function writeLook(): void
    {
        $this->configWriter->setMultiple([
            'theme' => 'Iou',
            'themeParams' => (object) [],
            'userThemesDisabled' => true,
            // The other boards have tabs without icons and no colour per kind of record.
            'tabIconsDisabled' => true,
            'scopeColorsDisabled' => true,
            // 18-01-2027 everywhere, instead of EspoCRM's "18 Jan, 2027".
            'dateFormat' => 'DD-MM-YYYY',
            'readableDateFormatDisabled' => true,
            'applicationDescription' => self::DESCRIPTION,
            // Shown at the end of the tab row, such as "Provincie Flevoland".
            'iouCrmOrganisation' => getenv('CRM_ORGANISATION') ?: null,
        ]);

        $this->mainPage->write(
            url: $this->env('CRM_URL'),
            image: getenv('CRM_OG_IMAGE') ?: 'og-image-crm.png',
            titlePrefix: getenv('CRM_OG_TITLE_PREFIX') ?: '',
            title: 'Relatiebeheer in één werkomgeving',
            description: self::DESCRIPTION,
            organisation: getenv('CRM_ORGANISATION') ?: null,
            language: (string) $this->config->get('language'),
        );

        // The rest once: after that, the menu and the dashboard are the administrator's.
        if ($this->config->get(self::LOOK_DONE_PARAM)) {
            return;
        }

        $this->configWriter->set(self::LOOK_DONE_PARAM, true);

        // The theme puts the tabs on top, where EspoCRM adds no tab for the dashboard.
        // Only to the menu as this command wrote it before.
        if ($this->config->get('tabList') === self::TABS) {
            $this->configWriter->set('tabList', ['Home', ...self::TABS]);
        }

        $this->replaceOwnDashlets();
    }

    /**
     * The dashboard of an earlier version showed the user's own activities and tasks,
     * which is an empty page for everyone who owns none. Now it shows everyone's, as
     * the lists do. Only the two dashlets this command wrote change.
     */
    private function replaceOwnDashlets(): void
    {
        $layout = $this->config->get('dashboardLayout');
        $options = clone (object) $this->config->get('dashletsOptions');
        $new = $this->dashletsOptions();
        $replaced = false;

        foreach (is_array($layout) ? $layout : [] as $tab) {
            foreach ($tab->layout ?? [] as $dashlet) {
                $old = ['iou-activities' => 'Activities', 'iou-tasks' => 'Tasks'][$dashlet->id ?? ''] ?? null;

                if ($old && $dashlet->name === $old) {
                    $dashlet->name = 'Records';
                    // Whole: the options of the old kind name no kind of record.
                    $options->{$dashlet->id} = $new->{$dashlet->id};
                    $replaced = true;
                }
            }
        }

        if (!$replaced) {
            return;
        }

        $this->configWriter->setMultiple([
            'dashboardLayout' => $layout,
            'dashletsOptions' => $options,
        ]);
    }

    private function dashletsOptions(): object
    {
        $isDutch = str_starts_with((string) $this->config->get('language'), 'nl');

        return (object) [
            'iou-review' => $this->recordsOptions(
                $isDutch ? 'Te bespreken organisaties' : 'Organisations to review',
                'Account',
                'nextReviewAt',
                [['nextReviewAt']],
            ),
            'iou-activities' => $this->recordsOptions(
                $isDutch ? 'Komende afspraken' : 'Upcoming meetings',
                'Meeting',
                'dateStart',
                [['parent'], ['dateStart']],
                'planned',
            ),
            'iou-tasks' => $this->recordsOptions(
                $isDutch ? 'Openstaande taken' : 'Open tasks',
                'Task',
                'dateEnd',
                [['parent'], ['dateEnd']],
                'actual',
            ),
        ];
    }

    /**
     * One dashlet with records: the name, and the fields behind or below it.
     *
     * @param string[][] $fields
     */
    private function recordsOptions(
        string $title,
        string $entityType,
        string $sortBy,
        array $fields,
        ?string $primaryFilter = null,
    ): object {
        $cell = fn (string $name) => (object) ['name' => $name];
        $name = (object) ['name' => 'name', 'link' => true];

        $rows = count($fields) === 1 ?
            [[$name, ...array_map($cell, $fields[0])]] :
            [[$name], array_map($cell, array_merge(...$fields))];

        return (object) [
            'title' => $title,
            'entityType' => $entityType,
            'primaryFilter' => $primaryFilter,
            'sortBy' => $sortBy,
            'sortDirection' => 'asc',
            'displayRecords' => 10,
            'expandedLayout' => (object) ['rows' => $rows],
        ];
    }

    /**
     * Where the CRM itself reaches Keycloak. That is the address the browser uses,
     * except on *.localhost: curl always takes such a name for the machine it runs
     * on, here the CRM's own container, so the trial uses the service's name.
     */
    private function keycloakUrlForServer(): string
    {
        $url = $this->env('CRM_KEYCLOAK_URL');
        $host = (string) parse_url($url, PHP_URL_HOST);

        return $host === 'localhost' || str_ends_with($host, '.localhost') ?
            $this->env('CRM_KEYCLOAK_LOCALHOST_URL') : $url;
    }

    private function writeDefaults(): void
    {
        $this->configWriter->setMultiple([
            self::DONE_PARAM => true,
            'applicationName' => 'CRM',
            'tabList' => ['Home', ...self::TABS],
            'quickCreateList' => self::RECORDS,
            'globalSearchEntityList' => ['Account', 'Contact'],
            'historyEntityList' => ['Meeting', 'Call'],
            'dashboardLayout' => [
                (object) [
                    'name' => 'CRM',
                    'layout' => [
                        $this->dashlet('iou-review', 'Records', 0, 0, 2, 4),
                        $this->dashlet('iou-activities', 'Records', 2, 0, 2, 4),
                        $this->dashlet('iou-tasks', 'Records', 0, 4, 2, 3),
                        $this->dashlet('iou-stream', 'Stream', 2, 4, 2, 3),
                    ],
                ],
            ],
            'dashletsOptions' => $this->dashletsOptions(),
            'weekStart' => 1,
            'defaultCurrency' => 'EUR',
            'baseCurrency' => 'EUR',
            'currencyList' => ['EUR'],
            'phoneNumberPreferredCountryList' => ['nl', 'be', 'de'],
            // Hours. A role taken away in Keycloak ends an open session at the latest then.
            'authTokenLifetime' => 12,
            'authTokenMaxIdleTime' => 8,
            // The version is pinned in crm/Dockerfile; no call to espocrm.com for a newer one.
            'adminNotificationsNewVersion' => false,
            'adminNotificationsNewExtensionVersion' => false,
        ]);
    }

    private function dashlet(string $id, string $name, int $x, int $y, int $width, int $height): object
    {
        return (object) [
            'id' => $id,
            'name' => $name,
            'x' => $x,
            'y' => $y,
            'width' => $width,
            'height' => $height,
        ];
    }

    /**
     * @param array<string, mixed> $access
     */
    private function createTeam(string $id, string $name, array $access, IO $io): void
    {
        $role = $this->entityManager->getEntityById(Role::ENTITY_TYPE, $id);

        if (!$role) {
            $role = $this->entityManager->getNewEntity(Role::ENTITY_TYPE);
            $role->setMultiple(['id' => $id, 'name' => $name] + $access);
            $this->entityManager->saveEntity($role);

            $io->writeLine("iou-setup: added role $name");
        }

        if ($this->entityManager->getEntityById(Team::ENTITY_TYPE, $id)) {
            return;
        }

        $team = $this->entityManager->getNewEntity(Team::ENTITY_TYPE);
        $team->setMultiple(['id' => $id, 'name' => $name]);
        $this->entityManager->saveEntity($team);

        $this->entityManager
            ->getRDBRepository(Team::ENTITY_TYPE)
            ->getRelation($team, 'roles')
            ->relate($role);

        $io->writeLine("iou-setup: added team $name");
    }

    /**
     * Everyone sees and edits everything; only a manager deletes, imports and exports.
     *
     * @return array<string, mixed>
     */
    private function userRole(): array
    {
        return $this->role('no', false);
    }

    /**
     * @return array<string, mixed>
     */
    private function managerRole(): array
    {
        return $this->role('all', true);
    }

    /**
     * @return array<string, mixed>
     */
    private function role(string $delete, bool $isManager): array
    {
        $data = array_fill_keys(self::UNUSED, false);

        foreach (self::RECORDS as $entityType) {
            $data[$entityType] = [
                'create' => 'yes',
                'read' => 'all',
                'edit' => 'all',
                'delete' => $delete,
                'stream' => 'all',
            ];
        }

        $data['Activities'] = true;
        $data['Calendar'] = true;
        $data['GlobalStream'] = true;
        $data['Import'] = $isManager;
        $data['User'] = ['read' => 'all', 'edit' => 'no'];
        $data['Team'] = ['read' => 'all'];

        $yesForManager = $isManager ? 'yes' : 'no';

        return [
            'data' => json_decode((string) json_encode($data)),
            'assignmentPermission' => 'all',
            'userPermission' => 'all',
            'messagePermission' => 'all',
            'mentionPermission' => 'all',
            'userCalendarPermission' => 'all',
            'portalPermission' => 'no',
            'groupEmailAccountPermission' => 'no',
            'exportPermission' => $yesForManager,
            'massUpdatePermission' => $yesForManager,
            'followerManagementPermission' => 'no',
            'auditPermission' => $yesForManager,
            'dataPrivacyPermission' => $yesForManager,
        ];
    }

    private function env(string $name): string
    {
        $value = getenv($name);

        if (!is_string($value) || $value === '') {
            throw new RuntimeException("$name is not set.");
        }

        return $value;
    }
}
