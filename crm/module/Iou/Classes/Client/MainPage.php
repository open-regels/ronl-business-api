<?php

namespace Espo\Modules\Iou\Classes\Client;

use Espo\Core\Utils\File\Manager as FileManager;
use RuntimeException;

/**
 * A copy of EspoCRM's main page (html/main.html) with the link preview in its head,
 * the language of the page, and zooming allowed.
 * Written on every start, so an EspoCRM update brings its own new page along.
 */
class MainPage
{
    public const FILE = 'data/iou/main.html';

    private const SOURCE = 'html/main.html';
    private const IMAGES = 'client/custom/modules/iou/img/';

    public function __construct(private FileManager $fileManager) {}

    /**
     * @param string $url The address of the CRM.
     * @param string $image A file in crm/client/iou/img, 1200 x 630.
     * @param string $titlePrefix Such as "[ACC] ".
     */
    public function write(
        string $url,
        string $image,
        string $titlePrefix,
        string $title,
        string $description,
        ?string $organisation,
        string $language,
    ): void {
        if (!is_file(self::IMAGES . $image)) {
            throw new RuntimeException("CRM_OG_IMAGE: no file $image in crm/client/iou/img.");
        }

        $url = rtrim($url, '/');
        $alt = 'CRM' . ($organisation ? " van $organisation" : '') . ': alle relaties op één plek';

        $tags = [
            // Everything is behind a login: nothing to find for a search engine.
            ['name', 'robots', 'noindex, nofollow'],
            ['property', 'og:type', 'website'],
            ['property', 'og:site_name', 'ronl. werkomgeving'],
            ['property', 'og:locale', 'nl_NL'],
            ['property', 'og:url', "$url/"],
            ['property', 'og:title', $titlePrefix . $title],
            ['property', 'og:description', $description],
            ['property', 'og:image', "$url/" . self::IMAGES . $image],
            ['property', 'og:image:type', 'image/png'],
            ['property', 'og:image:width', '1200'],
            ['property', 'og:image:height', '630'],
            ['property', 'og:image:alt', $alt],
            ['name', 'twitter:card', 'summary_large_image'],
        ];

        $html = '';

        foreach ($tags as [$attribute, $name, $content]) {
            // Braces: EspoCRM fills in {{names}} in this page.
            $content = str_replace(
                ['{', '}'],
                ['&#123;', '&#125;'],
                htmlspecialchars($content, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')
            );

            $html .= "        <meta $attribute=\"$name\" content=\"$content\">\n";
        }

        $page = $this->fileManager->getContents(self::SOURCE);
        $count = 0;
        // A callback: in a replacement text, a "$1" in a setting would be filled in.
        $page = preg_replace_callback('~^(\s*)</head>~m', fn ($match) => $html . $match[0], $page, 1, $count);

        if (!$page || $count !== 1) {
            throw new RuntimeException('iou-setup: no </head> in ' . self::SOURCE . '.');
        }

        // Two things a screen reader and a phone need: the language of the page, and
        // room to zoom in, which EspoCRM forbids (WCAG 3.1.1 and 1.4.4).
        $page = str_replace('<html>', '<html lang="' . substr($language, 0, 2) . '">', $page);
        $page = str_replace(', maximum-scale=1.0, user-scalable=no', '', $page);

        $this->fileManager->putContents(self::FILE, $page);
    }
}
