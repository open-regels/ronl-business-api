/** The menu item "Terug naar de borden": the landing page the user came from. */
define('iou:handlers/navbar-menu', ['action-handler'], (ActionHandler) => {
  return class extends ActionHandler {
    home() {
      window.location.assign(this.view.getConfig().get('iouCrmHomeUrl'));
    }
  };
});
