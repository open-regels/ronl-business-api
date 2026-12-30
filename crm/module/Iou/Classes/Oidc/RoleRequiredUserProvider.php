<?php

namespace Espo\Modules\Iou\Classes\Oidc;

use Espo\Core\Authentication\Oidc\ConfigDataProvider;
use Espo\Core\Authentication\Oidc\UserProvider;
use Espo\Core\Authentication\Oidc\UserProvider\DefaultUserProvider;
use Espo\Core\Authentication\Oidc\UserProvider\UserInfo;
use Espo\Core\Utils\Log;
use Espo\Entities\User;

/**
 * Lets a Keycloak user in only with a role that is mapped to a team (crm-user or
 * crm-admin; Setup writes the mapping).
 *
 * EspoCRM alone would create an account for everyone the realm signs in, citizens
 * included, only without a team. The rule is here and not in Keycloak's sign-in
 * flow because that flow does not run to its end for a user who comes in through
 * an identity provider such as Entra ID, and an organisation with its own
 * Keycloak would have to build it again.
 */
class RoleRequiredUserProvider implements UserProvider
{
    public function __construct(
        private DefaultUserProvider $userProvider,
        private ConfigDataProvider $configDataProvider,
        private Log $log,
    ) {}

    public function get(UserInfo $userInfo): ?User
    {
        if (array_intersect($this->mappedRoles(), $this->rolesOf($userInfo)) === []) {
            $this->log->warning("OIDC: sign-in refused, the user has no role that gives access to the CRM.");

            return null;
        }

        return $this->userProvider->get($userInfo);
    }

    /**
     * @return string[]
     */
    private function mappedRoles(): array
    {
        $columns = $this->configDataProvider->getTeamColumns() ?? (object) [];
        $roles = [];

        foreach ($this->configDataProvider->getTeamIds() ?? [] as $teamId) {
            $role = $columns->$teamId->group ?? null;

            if (is_string($role) && $role !== '') {
                $roles[] = $role;
            }
        }

        return $roles;
    }

    /**
     * @return string[]
     */
    private function rolesOf(UserInfo $userInfo): array
    {
        $claim = $this->configDataProvider->getGroupClaim();
        $value = $claim ? $userInfo->get($claim) : null;

        return array_filter(is_array($value) ? $value : [$value], is_string(...));
    }
}
