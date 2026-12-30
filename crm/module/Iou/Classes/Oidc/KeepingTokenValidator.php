<?php

namespace Espo\Modules\Iou\Classes\Oidc;

use Espo\Core\Authentication\Jwt\SignatureVerifierFactory;
use Espo\Core\Authentication\Jwt\Token;
use Espo\Core\Authentication\Oidc\ConfigDataProvider;
use Espo\Core\Authentication\Oidc\TokenValidator;

/**
 * EspoCRM's own check of the ID token, which also keeps a valid one for the
 * sign-out. The signature is the last thing EspoCRM checks. A user without a CRM
 * role is refused after this, and can still sign out of Keycloak.
 */
class KeepingTokenValidator extends TokenValidator
{
    public function __construct(
        ConfigDataProvider $configDataProvider,
        SignatureVerifierFactory $signatureVerifierFactory,
        private IdTokenCookie $idTokenCookie,
    ) {
        parent::__construct($configDataProvider, $signatureVerifierFactory);
    }

    public function validateSignature(Token $token): void
    {
        parent::validateSignature($token);

        $this->idTokenCookie->store($token->getToken());
    }
}
