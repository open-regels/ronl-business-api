/**
 * Which tabs fit on the blue tab row, for the theme Iou. EspoCRM's own calculation
 * assumes that the tabs share one row with the logo and the search; here they have a
 * row of their own. Tabs that do not fit go into the menu "…", as in EspoCRM.
 */
define('iou:handlers/navbar-adjustment', [], () => {
  /** Below this width EspoCRM shows its own collapsed menu. */
  const SMALL = 768;

  return class {
    constructor(view) {
      this.tabs = view.element.querySelector('ul.tabs');
      this.more = this.tabs.querySelector(':scope > li.more');
      this.menu = this.more.querySelector(':scope > ul');
      this.organisation = view.element.querySelector('.iou-organisation-container');
      // What an administrator put under "more" stays there.
      this.movable = [...this.tabs.querySelectorAll(':scope > li.not-in-more')];
      this.fixed = this.menu.children.length > 0;

      this.observer = new ResizeObserver(() => this.fit());
      view.once('remove', () => this.observer.disconnect());
    }

    process() {
      this.observer.observe(this.tabs.closest('.navbar'));
      // The labels get wider once Inter has loaded.
      document.fonts?.ready.then(() => this.fit());
    }

    fit() {
      this.movable.forEach((tab) => this.tabs.insertBefore(tab, this.more));
      this.more.classList.toggle('hidden', !this.fixed);

      if (window.innerWidth < SMALL) {
        return;
      }

      const available =
        this.tabs.closest('.navbar').clientWidth - (this.organisation?.offsetWidth ?? 0) - 16;
      const needed = () => [...this.tabs.children].reduce((sum, tab) => sum + tab.offsetWidth, 0);

      for (let i = this.movable.length - 1; i > 0 && needed() > available; i--) {
        this.more.classList.remove('hidden');
        this.menu.prepend(this.movable[i]);
      }
    }

    /** EspoCRM asks this when a group of tabs opens; false: place it as usual. */
    handleGroupMenuPosition() {
      return false;
    }
  };
});
