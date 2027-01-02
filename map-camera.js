(function (g) {
  'use strict';

  function rotate(p, degrees) {
    const radians = degrees * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    return L.point(c * p.x - s * p.y, s * p.x + c * p.y);
  }

  function mount(map, viewport) {
    const container = map.getContainer(), pane = map.getPane('mapPane');
    const turn = document.createElement('div');
    turn.className = 'map-turn';
    pane.before(turn);
    turn.append(pane);
    let expanded = false, bearing = 0;

    // Lägg hörnen på den roterade kartan utanför skärmen även när telefonen står upp.
    function resize() {
      const { clientWidth: width, clientHeight: height } = viewport;
      const side = Math.ceil(Math.hypot(width, height)) + 2;
      const center = map.getCenter();
      container.style.setProperty('--map-side', side + 'px');
      container.classList.toggle('map-expanded', expanded);
      map.invalidateSize({ pan: false, debounceMoveend: true });
      map.setView(center, map.getZoom(), { animate: false });
    }
    window.addEventListener('resize', () => { if (expanded) resize(); });

    function setBearing(value) {
      if (value === bearing) return;
      bearing = value;
      turn.style.transform = value ? `rotate(${-value}deg)` : '';
      container.style.setProperty('--map-bearing', value + 'deg');
    }
    function expand(on) {
      if (on === expanded) return;
      expanded = on;
      if (!on) setBearing(0);
      resize();
    }

    // Leaflet arbetar i kartans oroterade pixlar. Räkna tillbaka klick, zoom och drag från skärmen.
    const eventPoint = map.mouseEventToContainerPoint.bind(map);
    map.mouseEventToContainerPoint = event => {
      const p = eventPoint(event);
      if (!bearing) return p;
      const center = map.getSize().divideBy(2);
      return center.add(rotate(p.subtract(center), bearing));
    };
    const drag = map.dragging._draggable;
    drag.on('predrag', () => {
      if (!bearing) return;
      drag._newPos = drag._startPos.add(rotate(drag._newPos.subtract(drag._startPos), bearing));
    });

    map.on('popupopen', ({ popup }) => {
      const el = popup.getElement();
      if (el.firstElementChild?.classList.contains('map-popup-upright')) return;
      const inner = document.createElement('div');
      inner.className = 'map-popup-upright';
      inner.append(...el.childNodes);
      el.append(inner);
    });

    function ahead(ll, zoom, course, headingUp) {
      if (course == null) return ll;
      const distance = Math.min(115, viewport.clientHeight * 0.17, viewport.clientWidth * (headingUp ? 0.32 : 0.23));
      const offset = rotate(L.point(0, -distance), course);
      return map.unproject(map.project(ll, zoom).add(offset), zoom);
    }

    return { expand, setBearing, getBearing: () => bearing, ahead };
  }

  g.MapCamera = { mount };
})(window);
