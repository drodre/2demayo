/** Small DOM binding helpers kept dependency-free for the local web UI. */
export function bindRuizButtons(root, run, activate) {
  root.querySelectorAll('[data-ruiz]').forEach((button) => {
    button.addEventListener('click', (event) => run(() => activate(
      event.currentTarget.dataset.ruiz === 'pair'
        ? ['jacinto_ruiz', 'alcalde_mostoles']
        : ['jacinto_ruiz'],
    )));
  });
}
