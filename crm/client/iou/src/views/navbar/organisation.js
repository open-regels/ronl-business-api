/** The organisation at the end of the tab row (setting CRM_ORGANISATION; empty: nothing). */
define('iou:views/navbar/organisation', ['views/site/navbar/item'], (ItemView) => {
  return class extends ItemView {
    template = 'iou:navbar/organisation';

    data() {
      return { name: this.getConfig().get('iouCrmOrganisation') };
    }

    isAvailable() {
      return !!this.getConfig().get('iouCrmOrganisation');
    }
  };
});
