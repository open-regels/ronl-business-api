<?php

namespace Espo\Modules\Iou\Classes\Client;

use Espo\Core\Utils\ClientManager as BaseClientManager;

/**
 * Serves EspoCRM's main page with the tags of the link preview (Open Graph) in it.
 * Unfurlers do not run JavaScript, and EspoCRM has no setting for these tags. In use
 * through metadata app/containerServices.json; iou-setup writes the page (MainPage).
 */
class ClientManager extends BaseClientManager
{
    public function display(?string $runScript = null, ?string $htmlFilePath = null, array $vars = []): void
    {
        if ($htmlFilePath === null && is_file(MainPage::FILE)) {
            $htmlFilePath = MainPage::FILE;
        }

        parent::display($runScript, $htmlFilePath, $vars);
    }
}
