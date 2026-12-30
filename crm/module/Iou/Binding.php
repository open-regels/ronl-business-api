<?php

namespace Espo\Modules\Iou;

use Espo\Core\Authentication\Jwt\SignatureVerifierFactory;
use Espo\Core\Authentication\Oidc\DefaultSignatureVerifierFactory;
use Espo\Core\Authentication\Oidc\Login;
use Espo\Core\Authentication\Oidc\TokenValidator;
use Espo\Core\Authentication\Oidc\UserProvider;
use Espo\Core\Binding\Binder;
use Espo\Core\Binding\BindingProcessor;
use Espo\Modules\Iou\Classes\Oidc\KeepingTokenValidator;
use Espo\Modules\Iou\Classes\Oidc\RoleRequiredUserProvider;

class Binding implements BindingProcessor
{
    public function process(Binder $binder): void
    {
        // Only the sign-in; the default provider still finds and creates users.
        $binder
            ->for(Login::class)
            ->bindImplementation(UserProvider::class, RoleRequiredUserProvider::class)
            ->bindImplementation(TokenValidator::class, KeepingTokenValidator::class);

        // As EspoCRM binds it for the class this one extends.
        $binder
            ->for(KeepingTokenValidator::class)
            ->bindImplementation(SignatureVerifierFactory::class, DefaultSignatureVerifierFactory::class);
    }
}
