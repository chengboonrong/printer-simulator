// The same viewer serves local, Android and Mac sessions with different controls.
(() => {
  document.querySelector('aside footer').insertAdjacentHTML('beforeend', `
    <button id="tour" aria-haspopup="dialog" title="Take the tour">Tour</button>
    <button id="hints" aria-pressed="false" title="Show or hide feature hints">Hints</button>
  `);
  const tour = document.querySelector('#tour');
  const hints = document.querySelector('#hints');

  function step(element, title, description, beacon) {
    return { element, popover: { title, description }, beacon };
  }

  const sample = step('#tests .buttons', 'Try order 027',
    'After the tour, choose Print receipt and check for RM 20.00. Then choose Print label to see the same order on a smaller sheet.');
  const history = step('#list', 'Review a job',
    'Select a job here to inspect it. Replay shows the animation again without sending another print. History clears when you quit the simulator.');
  const state = step('#printer', 'Test an empty roll',
    'Open the printer settings here. Set Paper to Empty and try printing. The printer should report an error. Set Paper back to OK to resume.');
  const connection = step('#meta', 'Connect your POS',
    'Use the IP and TCP port shown here for raw ESC/POS. If you see “Local samples only”, use the built-in samples or assign an IP when adding a printer.',
    { side: 'bottom', offsetY: 0 });
  const compose = step('#compose', 'Print your own design',
    'Combine text and images, choose a roll width and check the preview before printing. Reloading or closing the viewer discards your draft.');
  const playback = step('#speed', 'Inspect the paper feed',
    'Choose 0.5× to slow down a cut or Instant to see the finished job. Speed only affects playback.',
    { align: 'center' });
  const width = step('#roll', 'Check the label width',
    'Try 40 mm on the sample label. Shading marks the 136 dots outside the printable area. The guide keeps the image at its original size.',
    { align: 'center', offsetY: 0 });
  const stations = step('#manage-printers', 'Add another station',
    'Add Kitchen or Packing, then choose All printers to watch the latest job at each station. Each printer keeps its own settings and history.');
  const wifi = step('#wifi-open', 'Print over Wi-Fi',
    'On a trusted network, enter the sending device’s IPv4 address and choose a different Mac IP for each printer. Use TCP 9100 on the device.');

  tour.onclick = () => {
    // The width guide can disappear when a new job arrives. Keep it a standalone hint.
    const steps = [sample, history, playback, compose, state, connection, stations, wifi]
      .filter(({element}) => document.querySelector(element)?.getClientRects().length);
    driver.js.driver({
      steps, showProgress: true, disableActiveInteraction: true,
      animate: !reduceMotion.matches, duration: 180, stagePadding: 5, stageRadius: 8,
      prevBtnText: 'Back', nextBtnText: 'Next', doneBtnText: 'Finish',
      onDestroyed: () => tour.focus(),
    }).drive();
  };

  const productHints = driverHints.hints({
    hints: [connection, compose, playback, width, stations, wifi],
    beacon: { offsetX: -4, offsetY: 2 },
  });
  // Expanding settings or receiving a label can move controls without a window resize.
  const layout = new ResizeObserver(() => productHints.refresh());
  hints.onclick = () => {
    if (productHints.isVisible()) {
      layout.disconnect();
      productHints.hide();
    } else {
      productHints.restoreAll();
      productHints.show();
      for (const section of document.querySelectorAll('aside > *, .toolbar')) layout.observe(section);
    }
    hints.setAttribute('aria-pressed', String(productHints.isVisible()));
  };
})();
