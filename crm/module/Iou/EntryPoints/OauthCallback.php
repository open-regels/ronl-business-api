<?php

namespace Espo\Modules\Iou\EntryPoints;

use Espo\Core\Api\Request;
use Espo\Core\Api\Response;
use Espo\EntryPoints\OauthCallback as Base;

/**
 * Where Keycloak returns to. EspoCRM reads the answer from a popup window; IOU's
 * sign-in (client/iou/src/views/login.js) uses the window itself, and gets the
 * answer in the address of the CRM. Any other use of this page stays as it was.
 */
class OauthCallback extends Base
{
    public function run(Request $request, Response $response): void
    {
        $query = $request->getQueryParams();

        if (!str_starts_with((string) ($query['state'] ?? ''), 'iou-')) {
            parent::run($request, $response);

            return;
        }

        $answer = array_intersect_key($query, array_flip(['code', 'state', 'error']));

        $response
            ->setStatus(302)
            ->setHeader('Cache-Control', 'no-store')
            ->setHeader('Location', './?' . http_build_query($answer));
    }
}
