<?php

namespace Espo\Modules\Iou\EntryPoints;

use Espo\Core\Api\Request;
use Espo\Core\Api\Response;
use Espo\Core\Authentication\Oidc\ConfigDataProvider;
use Espo\Core\EntryPoint\EntryPoint;
use Espo\Core\EntryPoint\Traits\NoAuth;
use Espo\Modules\Iou\Classes\Oidc\EndSession;

/**
 * For a user Keycloak knows and the CRM refuses: sign out of Keycloak and come back.
 * The login view goes here by itself, and then tells the user.
 */
class IouSignOut implements EntryPoint
{
    use NoAuth;

    public function __construct(
        private ConfigDataProvider $configDataProvider,
        private EndSession $endSession,
    ) {}

    public function run(Request $request, Response $response): void
    {
        $response
            ->setStatus(302)
            ->setHeader('Cache-Control', 'no-store')
            ->setHeader('Location', $this->endSession->getUrl($this->configDataProvider->getSiteUrl()));
    }
}
