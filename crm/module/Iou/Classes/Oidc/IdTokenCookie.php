<?php

namespace Espo\Modules\Iou\Classes\Oidc;

use Espo\Core\Authentication\Oidc\ConfigDataProvider;

/**
 * Keeps the ID token of a sign-in in the user's browser until the sign-out:
 * Keycloak signs a user out without a question only when it gets that token back.
 * No script can read the cookie, and only pages of the CRM itself send it.
 */
class IdTokenCookie
{
    private const NAME = 'iou-crm-id-token';
    /** Seconds; an open session lasts 12 hours at most (authTokenLifetime in Setup). */
    private const LIFETIME = 12 * 3600;

    public function __construct(private ConfigDataProvider $configDataProvider)
    {}

    public function store(string $token): void
    {
        $this->write($token, time() + self::LIFETIME);
    }

    /** The token, if there is one. It is gone afterwards. */
    public function take(): ?string
    {
        $token = $_COOKIE[self::NAME] ?? null;

        if (!is_string($token) || $token === '') {
            return null;
        }

        $this->write('', 1);

        return $token;
    }

    private function write(string $value, int $expires): void
    {
        setcookie(self::NAME, $value, [
            'expires' => $expires,
            'path' => '/',
            'secure' => str_starts_with($this->configDataProvider->getSiteUrl(), 'https://'),
            'httponly' => true,
            'samesite' => 'Strict',
        ]);
    }
}
