(function () {
  'use strict';

  const P = {
    home: '<path d="M3 10.8 12 3l9 7.8"/><path d="M5.5 9.6V20h13V9.6"/><path d="M9.5 20v-5.4h5V20"/>',
    diary: '<path d="M12 6.5C9.8 4.8 6.9 4.4 4 5v13.1c2.9-.6 5.8-.2 8 1.5 2.2-1.7 5.1-2.1 8-1.5V5c-2.9-.6-5.8-.2-8 1.5Z"/><path d="M12 6.5v13.1"/><path d="M7 9.3c1.1-.1 2 .1 2.8.5M7 13c1.1-.1 2 .1 2.8.5M14.2 9.8c.8-.4 1.7-.6 2.8-.5M14.2 13.5c.8-.4 1.7-.6 2.8-.5"/>',
    camera: '<path d="M4 8.5h3l1.4-2.3h7.2L17 8.5h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="14" r="3.6"/>',
    coach: '<path d="M20.5 11.5a8.2 8.2 0 0 1-8.3 8.1 8.8 8.8 0 0 1-3.5-.7L3.5 21l1.7-4.8A8 8 0 0 1 4 11.5 8.3 8.3 0 0 1 12.3 3.4a8.2 8.2 0 0 1 8.2 8.1Z"/><path d="M8.5 11.8h.01M12.3 11.8h.01M16.1 11.8h.01"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.7-3.7 3.5-5.8 7.5-5.8s6.8 2.1 7.5 5.8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    chevronRight: '<path d="m9 5 7 7-7 7"/>',
    chevronLeft: '<path d="m15 5-7 7 7 7"/>',
    chevronDown: '<path d="m5 9 7 7 7-7"/>',
    chevronUp: '<path d="m5 15 7-7 7 7"/>',
    arrowRight: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    arrowLeft: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
    arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
    flame: '<path d="M12.2 21c3.8 0 6.8-2.8 6.8-6.7 0-3-1.8-5-3.6-6.8-.6 1.5-1.8 2.4-3 2.7.3-3-1.3-5.9-3.7-7.2.2 3-2.8 5.4-3.4 8.5-.9 4 2.3 9.5 6.9 9.5Z"/><path d="M12.3 21c-1.7 0-3-1.3-3-3 0-1.5 1.2-2.3 2-3.7.6 1.3 4 2.2 4 6.7"/>',
    leaf: '<path d="M20.5 3.5C11 3.5 4.2 7.3 4 14.2c-.1 3 2.2 5.8 5.5 5.8 7 0 10.6-7 11-16.5Z"/><path d="M4.5 20.5C8 15 12 11.5 17 9"/>',
    sprout: '<path d="M12 21v-8"/><path d="M12 13C6.5 13 4 10 3.5 5.5 8.5 5 12 7.5 12 13Z"/><path d="M12 10.5c.4-3.8 3-6 7.5-6.2 0 4.5-2.4 7.4-7.5 6.2Z"/>',
    sparkles: '<path d="m12 3 1.8 4.9L18.8 9.7l-5 1.8L12 16.4l-1.8-4.9-5-1.8 5-1.8L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/><path d="m5 2 .7 1.8L7.5 4.5l-1.8.7L5 7l-.7-1.8-1.8-.7 1.8-.7L5 2Z"/>',
    scale: '<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 9.5a5 5 0 0 1 8 0"/><path d="m12 10 2-2"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',
    dumbbell: '<path d="m6.5 6.5 11 11M4 7l3-3M17 20l3-3M2.5 8.5l6-6M15.5 21.5l6-6"/><path d="m7 5 2 2M5 7l2 2M15 17l2 2M17 15l2 2"/>',
    lock: '<rect x="4.5" y="10" width="15" height="11" rx="3"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/><path d="M12 14.5v2.5"/>',
    shield: '<path d="M12 21.5c4.8-2 7.5-5.3 7.5-10V5.8L12 2.5 4.5 5.8v5.7c0 4.7 2.7 8 7.5 10Z"/><path d="m8.7 11.9 2.2 2.2 4.4-4.5"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4.5 17v2.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V17"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4.5 17v2.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V17"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>',
    edit: '<path d="m4 20 .8-4.2L16.2 4.4a2.4 2.4 0 0 1 3.4 3.4L8.2 19.2 4 20Z"/><path d="m14.5 6.2 3.3 3.3"/>',
    pencil: '<path d="m4 20 .8-4.2L16.2 4.4a2.4 2.4 0 0 1 3.4 3.4L8.2 19.2 4 20Z"/><path d="m14.5 6.2 3.3 3.3"/>',
    send: '<path d="M21 3 10.2 13.8M21 3l-6.5 18-4.3-7.2L3 9.5 21 3Z"/>',
    refresh: '<path d="M20 7v5h-5"/><path d="M19 12a7.2 7.2 0 0 0-12.4-4.7L4 10"/><path d="M4 17v-5h5"/><path d="M5 12a7.2 7.2 0 0 0 12.4 4.7L20 14"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m3.5 17 5.2-5.2 3.7 3.6 2.8-2.6 5.3 5"/>',
    alert: '<path d="M10.3 4.2 2.7 17.4A2 2 0 0 0 4.4 20.4h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.3 2"/>',
    bowl: '<path d="M3.5 11.5h17a8.5 8.5 0 0 1-17 0Z"/><path d="M8.5 3v3.5M12 2v4.5M15.5 3v3.5"/><path d="M8 21h8"/>',
    key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.2 12.3 8.8-8.8M16 7.5l2.5 2.5M13.5 10l2.5 2.5"/>',
    wifi: '<path d="M2.5 8.8a14 14 0 0 1 19 0M5.7 12.3a9.3 9.3 0 0 1 12.6 0M8.8 15.7a4.8 4.8 0 0 1 6.4 0"/><circle cx="12" cy="19.2" r="1" fill="currentColor" stroke="none"/>',
    cloud: '<path d="M7.3 18.5h10.1a4 4 0 0 0 .7-7.9A6.3 6.3 0 0 0 6 9a4.8 4.8 0 0 0 1.3 9.5Z"/>',
    more: '<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="m3 3 18 18M10.5 6c.5-.1 1-.2 1.5-.2 6 0 9.5 6.2 9.5 6.2a17 17 0 0 1-3 3.8M6.3 7.7A16 16 0 0 0 2.5 12S6 18.5 12 18.5c1.4 0 2.7-.3 3.9-.8"/><path d="M9.8 9.8a3 3 0 0 0 4.4 4.4"/>',
    run: '<path d="M14.5 4.5a2 2 0 1 0 .01 0Z"/><path d="m9 21 2.2-6.2-2.7-2.3 1.8-5 3.7-1.3 3.2 3.3 2.8.7"/><path d="m13 14.5 4.2 2.8L18 21M7.5 15.5l-2.7 1L3.5 20"/>',
    walk: '<ellipse cx="8" cy="6" rx="2.6" ry="3.4" transform="rotate(-18 8 6)"/><ellipse cx="17" cy="4.5" rx="2.3" ry="3.1" transform="rotate(16 17 4.5)"/><path d="M6 12c.7-1.4 2.3-2 4-1.5l1.7.7-1.6 4.2-2.5 3.3H5.5M15 10c1.4-.4 3 .1 3.8 1.3l1.7 4.2-1.1 2.2-2.7-.6.5-4-2.2-1.8"/>',
    bike: '<circle cx="5.5" cy="17" r="3.8"/><circle cx="18.5" cy="17" r="3.8"/><path d="M5.5 17 9 9h5l4.5 8M9 9l4.5 8H5.5M14 9l-1-3h3M12 6h4.5"/>',
    waves: '<path d="M2.5 8c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 4 2M2.5 13c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 4 2M2.5 18c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 4 2"/>',
    activity: '<path d="M2.5 12h4l2.3-7 5.3 14 2.4-7h5"/>',
    yoga: '<circle cx="12" cy="4.8" r="2.2"/><path d="M12 8v6M5 10.5c2 1.2 4.5 2 7 2s5-.8 7-2M12 14c-2.8 0-4.5 2.2-4.5 4.5M12 14c2.8 0 4.5 2.2 4.5 4.5M5 20c2.3-1.7 4.7-2.2 7-2.2s4.7.5 7 2.2"/>',
    clockSmall: '<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="9"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
    bookmark: '<path d="M6 3.5h12v17l-6-4-6 4v-17Z"/>'
    ,sunrise: '<path d="M3 18h18M6.5 21h11"/><path d="M7.5 18a4.5 4.5 0 0 1 9 0"/><path d="m12 5 0-3M4.6 9.3 2.5 7.5M19.4 9.3l2.1-1.8M1.5 14h3M19.5 14h3"/>'
    ,sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>'
  };

  window.icon = function icon(name, size, cls) {
    const s = size || 20;
    const c = cls ? ' ' + cls : '';
    const body = P[name] || P.info;
    return `<svg class="icon${c}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  };
})();
