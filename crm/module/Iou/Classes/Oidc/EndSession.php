<?php

namespace Espo\Modules\Iou\Classes\Oidc;

use Espo\Core\Authentication\Oidc\ConfigDataProvider;

/**
 * The address that ends the Keycloak session and then goes to $returnTo, one of the
 * client's post-logout redirect URIs. Without a kept ID token Keycloak asks first.
 */
class EndSession
{
    public function __construct(
        private ConfigDataProvider $configDataProvider,
        private IdTokenCookie $idTokenCookie,
    ) {}

    public function getUrl(string $returnTo): string
    {
        return $this->configDataProvider->getLogoutUrl() . '?' . http_build_query(array_filter([
            'client_id' => $this->configDataProvider->getClientId(),
            'post_logout_redirect_uri' => $returnTo,
            'id_token_hint' => $this->idTokenCookie->take(),
        ]));
    }
}
