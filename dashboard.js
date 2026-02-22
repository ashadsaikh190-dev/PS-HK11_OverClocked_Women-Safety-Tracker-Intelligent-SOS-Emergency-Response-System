const supabaseUrl = "https://nianoafaavkiiviffbbt.supabase.co";
const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5pYW5vYWZhYXZraWl2aWZmYmJ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA1MzMzOTksImV4cCI6MjA4NjEwOTM5OX0.2Jdmy5kk1-Kx2-AJZMJwfOPLuHU0XsjAaZXL6ODR9mk"; // keep your key here

const supabaseClient = window.supabase.createClient(supabaseUrl, supabaseKey);

let map;
let markersMap = {}; // store markers keyed by alert id for efficient updates
let latestAlerts = []; // cached latest fetched alerts for client-side filtering

function initMap() {
  map = new google.maps.Map(document.getElementById("map"), {
    zoom: 5,
    center: { lat: 20.5937, lng: 78.9629 } // India center
  });
}

// Clear old markers
function clearMarkers() {
  Object.keys(markersMap).forEach(k => {
    try { markersMap[k].setMap(null); } catch (e) { }
    delete markersMap[k];
  });
}

async function showAlerts(data) {
  const container = document.getElementById("alerts");
  if (!container) return;

  // reconcile markers instead of wiping and recreating all
  const presentIds = new Set();
  // update stats bar (compute quickly from data without waiting for geocoding)
  const statsBar = document.getElementById('statsBar');
  if (statsBar) {
    const total = data ? data.length : 0;
    const pending = data ? data.filter(d => d.progress === 'PENDING').length : 0;
    const inProgress = data ? data.filter(d => d.progress === 'IN_PROGRESS').length : 0;
    const resolved = data ? data.filter(d => d.progress === 'RESOLVED').length : 0;
    statsBar.innerHTML = `
      <div class="stat"><div class="num">${total}</div><div class="label">Total</div></div>
      <div class="stat"><div class="num">${pending}</div><div class="label">Pending</div></div>
      <div class="stat"><div class="num">${inProgress}</div><div class="label">In Progress</div></div>
      <div class="stat"><div class="num">${resolved}</div><div class="label">Resolved</div></div>
    `;
  }

  // handle empty or missing data gracefully
  if (!data || data.length === 0) {
    container.innerHTML = '<p class="no-alerts">No alerts at the moment.</p>';
    return;
  }

  // fallback geocoding using OpenStreetMap Nominatim (no Google API key required)
  async function getAddress(lat, lng) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
      const res = await fetch(url);
      console.log('nominatim status', res.status, url);
      if (!res.ok) return 'Address not found';
      const json = await res.json();
      console.log('nominatim', json);
      return json.display_name || 'Address not found';
    } catch (e) {
      console.error('Nominatim failed', e);
      return 'Address not found';
    }
  }

  let output = "";

  // build cards sequentially so we can await address for each (skip geocode if DB has it)
  for (const item of data) {
    let color = "red";
    let label = "🔴 Pending";

    if (item.progress === "IN_PROGRESS") {
      color = "orange";
      label = "🟡 In Progress";
    }

    if (item.progress === "RESOLVED") {
      color = "green";
      label = "🟢 Resolved";
    }

    // prefer stored address column if present
    let addr = item.address && item.address.trim() ? item.address : null;
    let addrSource = null;
    if (addr) {
      addrSource = 'DB';
      console.log('using DB address for', item.id, addr);
    } else {
      // fallback to geocoding (may fail if service blocked)
      addr = await getAddress(item.latitude, item.longitude);
      addrSource = 'Nominatim';
    }

    output += `
      <div class="alert-card" style="border-left:6px solid ${color}; cursor:pointer;" onclick="onCardClick('${item.id}', ${item.latitude}, ${item.longitude})">
        <h3>🚨 SOS ALERT</h3>
        <p><b>Status:</b> <span style="color:${color}">${label}</span></p>
        <p>📍 Latitude: ${item.latitude}</p>
        <p>📍 Longitude: ${item.longitude}</p>
        <p>📍 ${addr}</p>
        <p>🕒 ${new Date(item.created_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</p>

        <div class="btn-group">
          <button class="btn-progress" onclick="updateProgress('${item.id}','IN_PROGRESS')">
            In Progress
          </button>
          <button class="btn-resolved" onclick="updateProgress('${item.id}','RESOLVED')">
            Resolved
          </button>
        </div>
      </div>
    `;

    const idKey = item.id;
    presentIds.add(String(idKey));

    const latNum = parseFloat(item.latitude);
    const lngNum = parseFloat(item.longitude);

    // if alert is resolved, remove marker if exists and skip creating
    if ((item.progress || '').toUpperCase() === 'RESOLVED') {
      if (markersMap[idKey]) {
        try { markersMap[idKey].setMap(null); } catch (e) { }
        delete markersMap[idKey];
      }
    } else {
      if (markersMap[idKey]) {
        // move existing marker
        try { markersMap[idKey].setPosition({ lat: latNum, lng: lngNum }); } catch (e) { }
      } else {
        // create new marker
        markersMap[idKey] = new google.maps.Marker({
          position: { lat: latNum, lng: lngNum },
          map: map,
          title: "SOS Alert"
        });
      }
    }

    // if we fetched the address via Nominatim, persist it back to Supabase
    // do this asynchronously so UI doesn't block
    if (addrSource === 'Nominatim' && addr && addr !== 'Address not found') {
      supabaseClient
        .from('alerts')
        .update({ address: addr })
        .eq('id', item.id)
        .then(({ error }) => {
          if (error) console.log('Failed to save address to DB for', item.id, error);
          else console.log('Saved address to DB for', item.id);
        })
        .catch(e => console.log('Error saving address', e));
    }
  }

  container.innerHTML = output;

  // remove markers that are no longer present in this dataset
  Object.keys(markersMap).forEach(k => {
    if (!presentIds.has(String(k))) {
      try { markersMap[k].setMap(null); } catch (e) { }
      delete markersMap[k];
    }
  });
}

// Load alerts
async function loadAlerts() {
  const container = document.getElementById('alerts');
  const { data, error } = await supabaseClient
    .from('alerts')
    .select('*')
    .order('created_at', { ascending: false }); // newest first

  if (error) {
    console.error('Error fetching alerts:', error);
    if (container) {
      container.innerHTML = '<p class="no-alerts">Failed to load alerts (see console)</p>';
    }
    return null;
  }

  console.log('alerts data', data);
  if (data) {
    latestAlerts = data; // cache for filtering
    await showAlerts(data);
  }
  return data;
}

// apply filters from UI to cached `latestAlerts` and re-render
function applyFilters() {
  const q = (document.getElementById('searchInput') && document.getElementById('searchInput').value || '').trim().toLowerCase();
  const status = (document.getElementById('statusFilter') && document.getElementById('statusFilter').value) || 'ALL';

  let filtered = latestAlerts.slice();
  if (status && status !== 'ALL') {
    filtered = filtered.filter(a => (a.progress || '').toUpperCase() === status);
  }

  if (q) {
    filtered = filtered.filter(a => {
      const idStr = (a.id || '').toString().toLowerCase();
      const addr = (a.address || '').toLowerCase();
      const lat = (a.latitude || '').toString().toLowerCase();
      const lng = (a.longitude || '').toString().toLowerCase();
      return idStr.includes(q) || addr.includes(q) || lat.includes(q) || lng.includes(q);
    });
  }

  // render filtered set
  showAlerts(filtered);
}

// wire filter inputs (debounced for search)
function setupFilters() {
  const search = document.getElementById('searchInput');
  const status = document.getElementById('statusFilter');
  const clear = document.getElementById('clearFilters');
  if (!search || !status) return;

  let timer = null;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(applyFilters, 300);
  });
  status.addEventListener('change', applyFilters);
  if (clear) {
    clear.addEventListener('click', () => {
      search.value = '';
      status.value = 'ALL';
      applyFilters();
    });
  }
}


// Update progress (button function)
async function updateProgress(id, newStatus) {
  const { error } = await supabaseClient
    .from("alerts")
    .update({ progress: newStatus })
    .eq("id", id);

  if (error) {
    alert("Update failed");
    console.log(error);
  } else {
    loadAlerts(); // refresh UI
  }
}

// REALTIME updates (INSERT + UPDATE)
supabaseClient
  .channel('alerts-channel')
  .on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'alerts' },
    async payload => {
      // update a single alert in realtime when possible to avoid full refresh
      try {
        const newRow = payload.new || null;
        if (newRow) {
          // update cached list
          const idx = latestAlerts.findIndex(a => a.id === newRow.id);
          if (idx >= 0) latestAlerts[idx] = newRow;
          else latestAlerts.unshift(newRow);

          // update marker for this single alert
          const idKey = newRow.id;
          const latNum = parseFloat(newRow.latitude);
          const lngNum = parseFloat(newRow.longitude);

          if ((newRow.progress || '').toUpperCase() === 'RESOLVED') {
            if (markersMap[idKey]) {
              try { markersMap[idKey].setMap(null); } catch (e) { }
              delete markersMap[idKey];
            }
          } else {
            if (markersMap[idKey]) {
              try { markersMap[idKey].setPosition({ lat: latNum, lng: lngNum }); } catch (e) { }
            } else {
              markersMap[idKey] = new google.maps.Marker({ position: { lat: latNum, lng: lngNum }, map: map, title: 'SOS Alert' });
            }
          }

          // re-render list/cards/stats with cached data
          showAlerts(latestAlerts.slice());

          // zoom to newest for inserts
          if (payload.eventType === 'INSERT' || payload.event === 'INSERT') {
            zoomTo(newRow.latitude, newRow.longitude);
          }
        } else {
          // fallback to full reload
          const data = await loadAlerts();
          if (data && data.length) zoomTo(data[0].latitude, data[0].longitude);
        }
      } catch (e) {
        console.error('Realtime handler error', e);
      }
    }
  )
  .subscribe();

// helper to recenter the map when an alert card is clicked
function zoomTo(lat, lng) {
  if (!map) return;
  map.setCenter({ lat: parseFloat(lat), lng: parseFloat(lng) });
  map.setZoom(15);
}

// called when a card is clicked: zoom and open control panel
function onCardClick(id, lat, lng) {
  try { zoomTo(lat, lng); } catch (e) { }
  showControlPanel(id);
}

// show a control panel under the map with victim details, live camera and audio
async function showControlPanel(alertId) {
  if (!alertId) return;

  // fetch the latest row for this alert
  let alertRow = latestAlerts.find(a => a.id === alertId);
  if (!alertRow) {
    const { data, error } = await supabaseClient.from('alerts').select('*').eq('id', alertId).single();
    if (error) {
      console.error('Failed loading alert for control panel', error);
      return;
    }
    alertRow = data;
  }

  // create control panel container if missing
  let panel = document.getElementById('controlPanel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'controlPanel';
    panel.style.padding = '16px';
    panel.style.borderTop = '1px solid #233040';
    panel.style.background = '#071025';
    panel.style.color = '#fff';
    panel.style.borderRadius = '8px';
    panel.style.margin = '18px 0';
    panel.style.boxSizing = 'border-box';
    panel.style.width = '100%';
    // Insert the panel directly under the map inside the left column (.map-card)
    const mapCard = document.querySelector('.map-card');
    const mapEl = document.getElementById('map');
    if (mapCard && mapEl && mapEl.parentNode === mapCard) {
      // place after the map element so it fills the gap under the map
      mapCard.insertBefore(panel, mapEl.nextSibling);
    } else if (mapCard) {
      mapCard.appendChild(panel);
    } else {
      // fallback: insert after main container
      const containerEl = document.querySelector('.container');
      if (containerEl && containerEl.parentNode) containerEl.parentNode.insertBefore(panel, containerEl.nextSibling);
      else document.body.appendChild(panel);
    }

    // make the panel visually match alert cards and be independently scrollable
    panel.style.borderLeft = '6px solid #ff4d4d';
    panel.style.boxShadow = '0 6px 14px rgba(2,6,23,0.35)';
    panel.style.borderRadius = '10px';
    panel.style.overflowY = 'auto';
    panel.style.maxHeight = '320px';
    panel.style.padding = '14px';
  }

  // support `details` JSON column (object or string) as a fallback for older schemas
  let extra = {};
  if (alertRow.details) {
    try {
      extra = (typeof alertRow.details === 'string') ? JSON.parse(alertRow.details) : alertRow.details;
    } catch (e) {
      extra = {};
    }
  }

  const name = alertRow.name || extra.name || 'N/A';
  const phone = alertRow.phone || alertRow.phone_number || extra.phone || 'N/A';
  const emergency = alertRow.emergency_contact || extra.emergencyContact || extra.emergency_contact || 'N/A';
  const destination = alertRow.destination || extra.destination || 'N/A';
  const message = alertRow.message || extra.message || 'N/A';
  const addr = alertRow.address || 'N/A';
  const created = alertRow.created_at ? new Date(alertRow.created_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}) : 'N/A';
  const status = alertRow.progress || 'N/A';

  // camera/audio fields (may be null)
  const cam = alertRow.camera_url || alertRow.camera || null;
  const aud = alertRow.audio_url || alertRow.audio || null;

  panel.innerHTML = `
    <h3>Control Panel — Alert ${alertId}</h3>
    <div style="display:flex;gap:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:260px">
        <h4>Victim Details</h4>
        <p><b>Name:</b> ${name}</p>
        <p><b>Phone:</b> ${phone}</p>
        <p><b>Emergency:</b> ${emergency}</p>
        <p><b>Destination:</b> ${destination}</p>
        <p><b>Message:</b> ${message}</p>
        <p><b>Address:</b> ${addr}</p>
        <p><b>Created:</b> ${created}</p>
        <p><b>Status:</b> ${status}</p>
      </div>
      <div style="flex:1;min-width:300px">
        <h4>Live Camera</h4>
        ${ cam ? `<video id="liveCam" controls autoplay muted playsinline style="width:100%;max-height:360px;background:#000"><source src="${cam}"></video>` : '<div style="padding:18px;border:1px dashed #ccc">No live camera URL available</div>' }
        <h4 style="margin-top:12px">Live Audio</h4>
        ${ aud ? `<audio id="liveAudio" controls style="width:100%"><source src="${aud}"></audio>` : '<div style="padding:8px;border:1px dashed #ccc">No live audio URL available</div>' }
      </div>
    </div>
  `;

  // attempt to play media (may be blocked by browser autoplay policies)
  setTimeout(() => {
    try {
      const v = document.getElementById('liveCam'); if (v && v.play) v.play().catch(()=>{});
      const a = document.getElementById('liveAudio'); if (a && a.play) a.play().catch(()=>{});
    } catch (e) { }
  }, 300);
}

initMap();
loadAlerts();
setupFilters();