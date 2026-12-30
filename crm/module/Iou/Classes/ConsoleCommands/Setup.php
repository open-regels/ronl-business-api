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
use Espo\ORM\EntityManager;
use RuntimeException;

/**
 * Makes the CRM ready for use without a manual step. start.sh runs it on every
 * start of crm-web, before the web server answers.
 *
 *   on every start   the address and the Keycloak sign-in, from the environment
 *   when missing     the teams "CRM users" and "CRM managers" and their roles
 *   once             menus, dashboard, formats and session length
 *
 * What an administrator changes afterwards in a role, a menu or a format stays.
 */
class Setup implements Command
{
    private const DONE_PARAM = 'iouCrmSetupDone';
    private const ROLE_CLAIM = 'crm_roles';

    private const USERS = 'iou-crm-users';
    private const MANAGERS = 'iou-crm-managers';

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
    ) {}

    public function run(Params $params, IO $io): void
    {
        $this->writeSignIn();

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
            'tabList' => ['Account', 'Contact', 'Meeting', 'Call', 'Task', 'Calendar'],
            'quickCreateList' => self::RECORDS,
            'globalSearchEntityList' => ['Account', 'Contact'],
            'historyEntityList' => ['Meeting', 'Call'],
            'dashboardLayout' => [
                (object) [
                    'name' => 'CRM',
                    'layout' => [
                        $this->dashlet('iou-review', 'Records', 0, 0, 2, 4),
                        $this->dashlet('iou-activities', 'Activities', 2, 0, 2, 4),
                        $this->dashlet('iou-tasks', 'Tasks', 0, 4, 2, 3),
                        $this->dashlet('iou-stream', 'Stream', 2, 4, 2, 3),
                    ],
                ],
            ],
            'dashletsOptions' => (object) [
                'iou-review' => (object) [
                    'title' => str_starts_with((string) $this->config->get('language'), 'nl') ?
                        'Te bespreken organisaties' : 'Organisations to review',
                    'entityType' => 'Account',
                    'sortBy' => 'nextReviewAt',
                    'sortDirection' => 'asc',
                    'displayRecords' => 10,
                    'expandedLayout' => (object) [
                        'rows' => [
                            [(object) ['name' => 'name', 'link' => true], (object) ['name' => 'nextReviewAt']],
                        ],
                    ],
                ],
            ],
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
