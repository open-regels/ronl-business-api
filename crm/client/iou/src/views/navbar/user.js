/**
 * The signed-in user in the top bar, as on the other boards: the name, and the pink
 * square "U" that logs out, like "Uitloggen" in the menu.
 */
define('iou:views/navbar/user', ['views/site/navbar/item'], (ItemView) => {
  return class extends ItemView {
    template = 'iou:navbar/user';

    events = {
      'click .iou-logout': () => this.getRouter().logout(),
    };

    data() {
      const user = this.getUser();

      return { id: user.id, name: user.get('name') || user.get('userName') };
    }
  };
});
