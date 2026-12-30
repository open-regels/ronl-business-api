<?php

namespace Espo\Modules\Iou\Classes\Oidc;

use Espo\Core\Authentication\AuthToken\AuthToken;
use Espo\Core\Authentication\Logout as LogoutInterface;
use Espo\Core\Authentication\Logout\Params;
use Espo\Core\Authentication\Logout\Result;
use Espo\Core\Utils\Config;
use Espo\Entities\User;
use Espo\ORM\EntityManager;

/**
 * Signs the user out of Keycloak too, without a question, and goes to CRM_HOME_URL.
 */
class Logout implements LogoutInterface
{
    public function __construct(
        private Config $config,
        private EntityManager $entityManager,
        private EndSession $endSession,
    ) {}

    public function logout(AuthToken $authToken, Params $params): Result
    {
        $home = (string) $this->config->get('iouCrmHomeUrl');
        $user = $this->entityManager->getRDBRepositoryByClass(User::class)->getById($authToken->getUserId());

        // The local administrator did not come through Keycloak.
        $url = $user?->isAdmin() ? $home : $this->endSession->getUrl($home);

        return Result::create()->withRedirectUrl($url);
    }
}
