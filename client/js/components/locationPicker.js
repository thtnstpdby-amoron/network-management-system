

const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const SEARCH_ZOOM = 15;

const DEFAULT_CENTER = { lat: -6.2088, lng: 106.8456 };
const DEFAULT_ZOOM = 12;

function lonLatToWorldPx(lon, lat, zoom) {
    const n = Math.pow(2, zoom) * TILE_SIZE;
    const x = (lon + 180) / 360 * n;
    const latRad = (lat * Math.PI) / 180;
    const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
    return { x, y };
}

function worldPxToLonLat(x, y, zoom) {
    const n = Math.pow(2, zoom) * TILE_SIZE;
    const lon = (x / n) * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
    const lat = (latRad * 180) / Math.PI;
    return { lat, lng: lon };
}

export function createLocationPicker({ latitude = null, longitude = null, onChange = () => {}, width = 420, height = 260 } = {}) {
    let zoom = (latitude != null && longitude != null) ? SEARCH_ZOOM : DEFAULT_ZOOM;
    let center = (latitude != null && longitude != null)
        ? { lat: latitude, lng: longitude }
        : { ...DEFAULT_CENTER };
    let marker = (latitude != null && longitude != null)
        ? { lat: latitude, lng: longitude }
        : null;

    const root = document.createElement('div');
    root.className = 'location-picker flex-col';
    root.innerHTML = `
        <div class="flex-row" style="gap:6px; margin-bottom:6px;">
            <input type="text" class="input-field lp-search" placeholder="Search a place..." style="flex:1;">
            <button type="button" class="btn btn-muted lp-search-btn">Find</button>
        </div>
        <div class="lp-viewport" style="position:relative; width:100%; height:${height}px; overflow:hidden; border:1px solid var(--border-color); border-radius:var(--radius-md); cursor:crosshair; background:#ddd; touch-action:none; user-select:none;">
            <div class="lp-tiles" style="position:absolute; left:0; top:0; width:100%; height:100%;"></div>
            <div class="lp-marker" style="position:absolute; display:none; pointer-events:none;">
                <div style="width:14px; height:14px; border-radius:50% 50% 50% 0; background:#c0392b; border:2px solid #fff; transform:translate(-50%,-100%) rotate(-45deg); box-shadow:0 1px 3px rgba(0,0,0,0.5);"></div>
            </div>
            <div class="flex-col" style="position:absolute; top:8px; right:8px; gap:2px;">
                <button type="button" class="btn btn-muted lp-zoom-in" style="width:26px; padding:2px 0; line-height:1;">+</button>
                <button type="button" class="btn btn-muted lp-zoom-out" style="width:26px; padding:2px 0; line-height:1;">-</button>
            </div>
            <div class="text-small" style="position:absolute; bottom:2px; right:4px; background:rgba(255,255,255,0.75); color:#000; padding:0 3px; font-size:10px; border-radius:2px;">© OpenStreetMap contributors</div>
        </div>
        <div class="flex-row" style="gap:6px; margin-top:6px;">
            <input type="text" class="input-field lp-lat" placeholder="Latitude" style="width:50%;" value="${marker ? marker.lat.toFixed(6) : ''}">
            <input type="text" class="input-field lp-lng" placeholder="Longitude" style="width:50%;" value="${marker ? marker.lng.toFixed(6) : ''}">
        </div>
    `;

    const viewportEl = root.querySelector('.lp-viewport');
    const tilesEl = root.querySelector('.lp-tiles');
    const markerEl = root.querySelector('.lp-marker');
    const latInput = root.querySelector('.lp-lat');
    const lngInput = root.querySelector('.lp-lng');
    const searchInput = root.querySelector('.lp-search');

    function topLeftWorldPx() {
        const centerPx = lonLatToWorldPx(center.lng, center.lat, zoom);
        return { x: centerPx.x - width / 2, y: centerPx.y - height / 2 };
    }

    function renderTiles() {
        const n = Math.pow(2, zoom);
        const topLeftPx = topLeftWorldPx();

        const firstTileX = Math.floor(topLeftPx.x / TILE_SIZE);
        const firstTileY = Math.floor(topLeftPx.y / TILE_SIZE);
        const lastTileX = Math.floor((topLeftPx.x + width) / TILE_SIZE);
        const lastTileY = Math.floor((topLeftPx.y + height) / TILE_SIZE);

        const frag = document.createDocumentFragment();
        for (let tx = firstTileX; tx <= lastTileX; tx++) {
            for (let ty = firstTileY; ty <= lastTileY; ty++) {
                if (ty < 0 || ty >= n) continue;
                const wrappedX = ((tx % n) + n) % n;
                const img = document.createElement('img');
                img.src = `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`;
                img.alt = '';
                img.width = TILE_SIZE;
                img.height = TILE_SIZE;
                img.draggable = false;
                img.style.position = 'absolute';
                img.style.left = `${tx * TILE_SIZE - topLeftPx.x}px`;
                img.style.top = `${ty * TILE_SIZE - topLeftPx.y}px`;
                frag.appendChild(img);
            }
        }
        tilesEl.innerHTML = '';
        tilesEl.appendChild(frag);

        positionMarker(topLeftPx);
    }

    function positionMarker(topLeftPx) {
        if (!marker) { markerEl.style.display = 'none'; return; }
        const px = lonLatToWorldPx(marker.lng, marker.lat, zoom);
        markerEl.style.display = '';
        markerEl.style.left = `${px.x - topLeftPx.x}px`;
        markerEl.style.top = `${px.y - topLeftPx.y}px`;
    }

    function setMarker(lat, lng, { recenter = false, notify = true } = {}) {
        marker = { lat, lng };
        if (recenter) center = { lat, lng };
        latInput.value = lat.toFixed(6);
        lngInput.value = lng.toFixed(6);
        renderTiles();
        if (notify) onChange(lat, lng);
    }

    let dragState = null;

    function pointerDown(x, y) {
        dragState = { startX: x, startY: y, startCenter: { ...center }, moved: false };
    }

    function pointerMove(x, y) {
        if (!dragState) return;
        const dx = x - dragState.startX;
        const dy = y - dragState.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragState.moved = true;
        if (!dragState.moved) return;

        const startPx = lonLatToWorldPx(dragState.startCenter.lng, dragState.startCenter.lat, zoom);
        const newCenter = worldPxToLonLat(startPx.x - dx, startPx.y - dy, zoom);
        center = newCenter;
        renderTiles();
    }

    function pointerUp(x, y) {
        if (!dragState) return;
        if (!dragState.moved) {
            const rect = viewportEl.getBoundingClientRect();
            const topLeftPx = topLeftWorldPx();
            const worldX = topLeftPx.x + (x - rect.left);
            const worldY = topLeftPx.y + (y - rect.top);
            const ll = worldPxToLonLat(worldX, worldY, zoom);
            setMarker(ll.lat, ll.lng);
        }
        dragState = null;
    }

    const onMouseDown = (e) => pointerDown(e.clientX, e.clientY);
    const onMouseMove = (e) => pointerMove(e.clientX, e.clientY);
    const onMouseUp = (e) => pointerUp(e.clientX, e.clientY);

    const onTouchStart = (e) => {
        if (e.touches.length !== 1) return;
        pointerDown(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onTouchMove = (e) => {
        if (e.touches.length !== 1 || !dragState) return;
        e.preventDefault();
        pointerMove(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onTouchEnd = (e) => {
        const t = e.changedTouches[0];
        if (t) pointerUp(t.clientX, t.clientY);
    };

    viewportEl.addEventListener('mousedown', onMouseDown);

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    viewportEl.addEventListener('touchstart', onTouchStart, { passive: true });
    viewportEl.addEventListener('touchmove', onTouchMove, { passive: false });
    viewportEl.addEventListener('touchend', onTouchEnd);

    root.querySelector('.lp-zoom-in').addEventListener('click', () => {
        zoom = Math.min(MAX_ZOOM, zoom + 1);
        renderTiles();
    });
    root.querySelector('.lp-zoom-out').addEventListener('click', () => {
        zoom = Math.max(MIN_ZOOM, zoom - 1);
        renderTiles();
    });

    function applyManualLatLng() {
        const lat = Number(latInput.value);
        const lng = Number(lngInput.value);
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
            center = { lat, lng };
            setMarker(lat, lng, { recenter: true });
        }
    }
    latInput.addEventListener('change', applyManualLatLng);
    lngInput.addEventListener('change', applyManualLatLng);

    async function doSearch() {
        const query = searchInput.value.trim();
        if (!query) return;
        try {
            const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`);
            const results = await res.json();
            if (!results.length) return;
            center = { lat: Number(results[0].lat), lng: Number(results[0].lon) };
            zoom = SEARCH_ZOOM;
            renderTiles();
        } catch {
        }
    }
    root.querySelector('.lp-search-btn').addEventListener('click', doSearch);
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
    });

    renderTiles();

    return {
        element: root,
        getValue: () => marker ? { latitude: marker.lat, longitude: marker.lng } : { latitude: null, longitude: null },

        destroy: () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        },
    };
}
