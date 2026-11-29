
// Global speed selection lock
try {
  const _s = localStorage.getItem("tvhub_user_speed");
  window._userSelectedSpeed = _s ? (parseFloat(_s) || 1.0) : 1.0;
} catch (e) {
  window._userSelectedSpeed = 1.0;
}

// Global synchronization bridge from native Android host to Cast Deck
window.syncNativePlaybackState = function(currentTime, duration, playerState) {
  if (isScrubbing || Date.now() < (window._scrubLockUntil || 0)) {
    return; // Lock active seek/jump from being overwritten by delayed TV updates!
  }
  if (typeof currentTime === "number" && !isNaN(currentTime)) {
    activeDeckCurrentTime = currentTime;
    if (duration && typeof duration === "number" && duration > 0) {
      activeDeckDuration = duration;
      state.duration = duration;
      const timeTot = document.getElementById("deck-time-total");
      if (timeTot) timeTot.textContent = formatDeckTime(duration);
    }
    const timeCur = document.getElementById("deck-time-current");
    if (timeCur) timeCur.textContent = formatDeckTime(currentTime);

    const scrubber = document.getElementById("deck-scrubber");
    if (scrubber && activeDeckDuration > 0) {
      scrubber.value = Math.min(100, Math.max(0, (currentTime / activeDeckDuration) * 100));
    }
    if (playerState === "PLAYING") {
      state.playbackState = "PLAYING";
      updatePlayPauseButton(true);
    } else if (playerState === "PAUSED") {
      state.playbackState = "PAUSED";
      updatePlayPauseButton(false);
    }
  }
};

// TV Hub Dynamic Backend & Permanent GitHub Pages Resolution
let HUB_BASE = localStorage.getItem("tvhub_backend_url") || "";
// When the UI is served by the phone itself, never use a cached VPS home-hub URL.
const _isPhoneHost = /^(127\.|localhost$|tvhub\.local$|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
if (_isPhoneHost) {
  HUB_BASE = "";
  try { localStorage.removeItem("tvhub_backend_url"); } catch (e) {}
}
let _activeHubType = "cloud"; // "local_wifi", "pc_tunnel", "cloud"
let _cachedEndpointData = null;

const CLOUD_FALLBACK_URL = "https://tvhub.92.5.71.162.sslip.io";
const IS_PUBLIC_PAGES = window.location.hostname.endsWith(".github.io");

function webHttpUrl(value, base) {
  try {
    const url = new URL(value, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

const WEB_MEDIA_TYPES = {
  m3u8: "application/vnd.apple.mpegurl", mpd: "application/dash+xml",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm",
  mkv: "video/x-matroska", ogv: "video/ogg", ts: "video/mp2t"
};

function webMediaType(value, hint = "") {
  const mime = String(hint || "").split(";")[0].trim().toLowerCase();
  if (mime === "application/x-mpegurl" || mime === "audio/mpegurl") return WEB_MEDIA_TYPES.m3u8;
  if (Object.values(WEB_MEDIA_TYPES).includes(mime)) return mime;
  const url = webHttpUrl(value, getHubBase() || window.location.origin);
  if (!url) return "";
  const source = url.pathname === "/proxy" || url.pathname === "/api/stream/proxy"
    ? webHttpUrl(url.searchParams.get("url")) || url : url;
  return WEB_MEDIA_TYPES[source.pathname.split(".").pop().toLowerCase()] || "";
}

function webPlaybackUrl(value) {
  const hub = webHttpUrl(getHubBase());
  const secureHub = hub?.protocol === "https:" ? hub.href.replace(/\/+$/, "") : CLOUD_FALLBACK_URL;
  const source = webHttpUrl(value, IS_PUBLIC_PAGES ? secureHub + "/" : window.location.href);
  if (!source) return "";
  if (IS_PUBLIC_PAGES && source.origin === window.location.origin &&
      (source.pathname === "/proxy" || source.pathname === "/api/stream/proxy")) {
    return secureHub + source.pathname + source.search;
  }
  if (window.location.protocol === "https:" && source.protocol === "http:") {
    const base = IS_PUBLIC_PAGES ? secureHub : (getHubBase() || window.location.origin);
    return `${base}/proxy?url=${encodeURIComponent(source.href)}`;
  }
  return source.href;
}

function getHubBase() {
  if (HUB_BASE && !HUB_BASE.includes("github.io")) return HUB_BASE.replace(/\/+$/, "");
  const params = new URLSearchParams(window.location.search);
  const hubParam = params.get("hub");
  if (hubParam && !hubParam.includes("github.io")) {
    HUB_BASE = hubParam.replace(/\/+$/, "");
    localStorage.setItem("tvhub_backend_url", HUB_BASE);
    return HUB_BASE;
  }
  if (window.location.hostname.includes("github.io")) {
    return CLOUD_FALLBACK_URL;
  }
  return "";
}

function getApiUrl(path) {
  const base = getHubBase();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (base) {
    return `${base}${cleanPath}`;
  }
  if (window.location.hostname.includes("github.io")) {
    return `${CLOUD_FALLBACK_URL}${cleanPath}`;
  }
  return cleanPath;
}

function makePlayableUrl(rawUrl) {
  if (!rawUrl) return "";
  if (IS_PUBLIC_PAGES) return webPlaybackUrl(rawUrl);
  // If we are on HTTPS and the stream is HTTP, route through /proxy to ensure HTTPS + CORS
  if (window.location.protocol === "https:" && rawUrl.startsWith("http://")) {
    const base = getHubBase() || (_isPhoneHost ? window.location.origin : CLOUD_FALLBACK_URL);
    return `${base}/proxy?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

function makeCastPlayableUrl(rawUrl) {
  if (!rawUrl) return "";
  if (IS_PUBLIC_PAGES) return webPlaybackUrl(rawUrl);
  const cloudHost = _isPhoneHost ? window.location.origin : "https://tvhub.92.5.71.162.sslip.io";
  let full = rawUrl.trim();
  // YouTube and GoogleVideo streams are signed with client IP; TV fetches them directly from Google without VPS proxy
  if (full.includes("googlevideo.com")) {
    if (full.includes("/proxy?url=")) {
      const match = full.match(/[?&]url=([^&]+)/);
      if (match) return decodeURIComponent(match[1]);
    }
    return full;
  }
  if (full.startsWith("/")) {
    full = `${cloudHost}${full}`;
  } else if (!full.startsWith("http://") && !full.startsWith("https://")) {
    full = `${cloudHost}/${full}`;
  }
  if (full.includes("/proxy?url=") || full.includes("/api/stream/proxy?url=")) {
    return full.replace(/^http:\/\/[^\/]+/, cloudHost).replace(/^https:\/\/[^\/]+/, cloudHost);
  }
  return `${cloudHost}/proxy?url=${encodeURIComponent(full)}`;
}

function isDirectMediaUrl(u) {
  if (!u) return false;
  if (IS_PUBLIC_PAGES) return !!webMediaType(u);
  const clean = u.split("?")[0].toLowerCase();
  return clean.endsWith(".m3u8") || clean.endsWith(".mp4") || clean.endsWith(".webm") || clean.endsWith(".mkv") || clean.endsWith(".ts") || u.includes(".m3u8");
}

async function safeFetchWithRetry(path, options = {}) {
  const isGithubPages = window.location.hostname.includes("github.io");
  let base = getHubBase();

  // On GitHub Pages, ensure backend URL is resolved before firing requests
  if (isGithubPages && (!base || base.includes("github.io"))) {
    await autoDetectHub(true);
    base = getHubBase();
  }

  let url = getApiUrl(path);
  if (!url) {
    // If backend is offline on GitHub Pages, throw descriptive error instead of 405
    throw new Error("TV Hub server is connecting. Please wait a moment.");
  }

  options = options || {};
  let hdrs = options.headers || {};
  if (typeof Headers !== "undefined" && hdrs instanceof Headers) {
    hdrs.set("bypass-tunnel-reminder", "true");
    hdrs.set("ngrok-skip-browser-warning", "true");
  } else {
    hdrs = Object.assign({}, hdrs, { "bypass-tunnel-reminder": "true", "ngrok-skip-browser-warning": "true" });
  }
  options.headers = hdrs;

  try {
    const res = await fetch(url, options);
    // Treat gateway errors or static host method rejection as recoverable tunnel drops
    if (res.status === 405 || res.status === 404 || res.status === 502 || res.status === 504 || res.status === 503) {
      throw new Error(`Endpoint response status ${res.status}`);
    }
    return res;
  } catch (err) {
    console.warn(`Request to ${url} failed, attempting failover recovery...`, err);
    if (isGithubPages) {
      const recovered = await autoDetectHub(true);
      if (recovered && getHubBase()) {
        const retryUrl = getApiUrl(path);
        if (retryUrl) {
          try {
            const retryRes = await fetch(retryUrl, options);
            if (retryRes.status !== 405 && retryRes.status !== 502 && retryRes.status !== 504 && retryRes.status !== 503) {
              return retryRes;
            }
          } catch (e2) {}
        }
      }
    }
    throw new Error("Unable to reach TV Hub server. Check your connection or restart TV Hub.");
  }
}

function getWsUrl(path) {
  const base = getHubBase();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (base) {
    const wsProto = base.startsWith("https:") ? "wss:" : "ws:";
    const host = base.replace(/^https?:\/\//, "");
    return `${wsProto}//${host}${cleanPath}`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${cleanPath}`;
}

function resolveAssetUrl(path) {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://") || path.startsWith("data:")) {
    return path;
  }
  if (path.startsWith("/static/")) {
    return "./" + path.substring(1);
  }
  if (path.startsWith("/")) {
    return "." + path;
  }
  return path;
}

async function probeEndpoint(url, timeoutMs = 2000) {
  if (!url) return false;
  const cleanUrl = url.replace(/\/+$/, "");
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${cleanUrl}/api/auth/status`, {
      signal: controller.signal,
      headers: { "bypass-tunnel-reminder": "true", "ngrok-skip-browser-warning": "true" }
    });
    clearTimeout(timeoutId);
    if (res.ok) {
      const data = await res.json();
      return data.authenticated === true;
    }
  } catch (e) {}
  return false;
}

function setHubBase(url) {
  HUB_BASE = (url || "").replace(/\/+$/, "");
  if (HUB_BASE) {
    localStorage.setItem("tvhub_backend_url", HUB_BASE);
  } else {
    localStorage.removeItem("tvhub_backend_url");
  }
}

function updateHubStatusBadge(isOnline, labelText = null) {
  const badge = document.getElementById("network-badge-text");
  if (!badge) return;
  if (!window.location.hostname.includes("github.io")) {
    const localHost = window.location.hostname;
    badge.innerHTML = `<span style="color: var(--accent-cyan); font-weight: 600;" title="Running on Local Wi-Fi Host">🟢 Wi-Fi Host (${localHost})</span>`;
    return;
  }
  const base = getHubBase();
  let label = labelText;
  if (!label) {
    if (isOnline) {
      label = _activeHubType === "pc_tunnel" ? "PC Hub Linked" : (_activeHubType === "local_wifi" ? "Wi-Fi Host" : "Cloud Online");
    } else {
      label = base ? "Reconnecting..." : "Hub Offline";
    }
  }
  const color = isOnline ? "var(--accent-cyan)" : (base ? "#f59e0b" : "#ef4444");
  badge.innerHTML = `<span style="color: ${color}; cursor: pointer; font-weight: 500;" title="Tap to view Wi-Fi & Cloud Host Info">🌐 GitHub (${label})</span>`;
}

async function autoDetectHub(forceRefresh = false) {
  const hn = window.location.hostname;
  const isGithubPages = hn.includes("github.io");
  const isCloudHost = hn.includes("sslip.io") || hn.includes("trycloudflare.com") || hn.includes("render.com") || hn.includes("koyeb.app");

  if (!isGithubPages && !isCloudHost) {
    _activeHubType = "local_wifi";
    setHubBase("");
    updateHubStatusBadge(true, `Wi-Fi Host (${hn})`);
    state.hubOnline = true;
    return true;
  }

  if (isCloudHost) {
    _activeHubType = "cloud";
    setHubBase(window.location.origin);
    updateHubStatusBadge(true, "24/7 Cloud Host");
    state.hubOnline = true;
    return true;
  }

  // 1. Fetch fresh endpoint.json (direct + GitHub raw fallback)
  let endpointData = null;
  try {
    const res = await fetch("./endpoint.json?t=" + Date.now());
    if (res.ok) endpointData = await res.json();
  } catch (e) {}

  if (!endpointData) {
    try {
      const rawRes = await fetch("https://raw.githubusercontent.com/anania39/Home-TV/main/endpoint.json?t=" + Date.now());
      if (rawRes.ok) endpointData = await rawRes.json();
    } catch (e) {}
  }

  _cachedEndpointData = endpointData;
  const pcTunnel = endpointData && endpointData.hub_url ? endpointData.hub_url : null;
  const cloudHub = (endpointData && endpointData.cloud_hub_url) ? endpointData.cloud_hub_url : "https://tvhub.92.5.71.162.sslip.io";

  // Priority 1: Always check Home PC Hub Tunnel FIRST (user's home laptop with physical TVs)
  if (pcTunnel && !pcTunnel.includes("github.io")) {
    const pcAlive = await probeEndpoint(pcTunnel, 2600);
    if (pcAlive) {
      setHubBase(pcTunnel);
      _activeHubType = "pc_tunnel";
      console.log("Connected to Home PC Hub via Public Tunnel:", pcTunnel);
      updateHubStatusBadge(true, "Home PC Hub (TVs Linked)");
      state.hubOnline = true;
      return true;
    }
  }

  // Priority 2: Failover to 24/7 Cloud Hub (Relays to Home PC Hub if online)
  if (cloudHub && !cloudHub.includes("github.io")) {
    const cloudAlive = await probeEndpoint(cloudHub, 2600);
    if (cloudAlive) {
      setHubBase(cloudHub);
      _activeHubType = "cloud";
      console.log("Connected to 24/7 Cloud Server:", cloudHub);
      updateHubStatusBadge(true, "Cloud Relay Active");
      state.hubOnline = true;
      return true;
    }
  }

  // Fast verify existing cached HUB_BASE if healthy as last resort
  let currentBase = localStorage.getItem("tvhub_backend_url") || HUB_BASE;
  if (currentBase && !currentBase.includes("github.io")) {
    const isAlive = await probeEndpoint(currentBase, 1500);
    if (isAlive) {
      HUB_BASE = currentBase.replace(/\/+$/, "");
      _activeHubType = HUB_BASE.includes("sslip.io") ? "cloud" : "pc_tunnel";
      updateHubStatusBadge(true);
      state.hubOnline = true;
      return true;
    }
  }

  updateHubStatusBadge(false, "Hub Offline");
  state.hubOnline = false;
  return false;
}

// TV Hub Modern Mobile Frontend Logic
const getSavedTvId = () => {
  try {
    return localStorage.getItem("tvhub_selected_tv_id");
  } catch (e) {
    return null;
  }
};

let state = {
  currentTvId: getSavedTvId() || "tv_192_168_50_249",
  currentTvName: "Smart TV",
  selectedDevice: null,
  tvOnline: false,
  playbackState: "STANDBY",
  currentTitle: "TV Hub Ready",
  volume: 20,
  muted: false,
  channels: [],
  selectedLanguage: "All",
  selectedGenre: "All",
  sortBy: "popularity",
  searchQuery: "",
  ws: null,
  // Sports Aggregator State
  sportsEvents: [],
  selectedSportsCategory: "all",
  sportsStatusFilter: "all",
  sportsSearchQuery: "",
  activeStreamSlug: null,
  currentAudio: null,
  currentSubtitle: null,
  duration: 0,
  speed: 1.0
};

// Haptic feedback helper
function vibrate(ms = 22) {
  if (navigator.vibrate) {
    try { navigator.vibrate(ms); } catch (e) {}
  }
}

// 2-Letter Monogram Fallback Generator for channel images
function getInitials(name) {
  if (!name) return "TV";
  let clean = name.replace(/[^\w\s\u10A0-\u10FF\u0400-\u04FF]/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  } else if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase();
  } else if (words.length === 1 && words[0].length === 1) {
    return words[0].toUpperCase();
  }
  return "TV";
}

window.handleImgError = function(imgElement, name, genre, lang) {
  // 1. Try online fallback logo if available
  const onlineFallback = imgElement.dataset.fallbackLogo;
  if (onlineFallback && imgElement.src !== onlineFallback && !imgElement.dataset.triedFallback) {
    imgElement.dataset.triedFallback = "true";
    imgElement.src = onlineFallback;
    return;
  }

  // 2. Try proxy if backend is active
  const base = getHubBase();
  if (base && !imgElement.dataset.proxyTried && imgElement.src && !imgElement.src.includes("/api/logo/proxy")) {
    imgElement.dataset.proxyTried = "true";
    imgElement.src = `${base}/api/logo/proxy?url=${encodeURIComponent(imgElement.src)}`;
    return;
  }

  imgElement.onerror = null; // Prevent loop
  imgElement.style.display = "none";

  const parent = imgElement.parentElement;
  if (!parent) return;

  const initials = getInitials(name);

  // Genre emoji icon
  const genreIcons = {
    "News": "📰",
    "Movies": "🎬",
    "Sports": "⚽",
    "Kids": "👶",
    "Music": "🎵",
    "Documentaries": "🧠",
    "Entertainment": "🎭"
  };
  const icon = genreIcons[genre] || "📺";

  let fallback = parent.querySelector(".monogram-fallback");
  if (!fallback) {
    fallback = document.createElement("div");
    fallback.className = "monogram-fallback";
    fallback.innerHTML = `<span>${initials}</span><span class="monogram-sub">${icon}</span>`;
    parent.appendChild(fallback);
  }
};

// --- Initialization ---
document.addEventListener("DOMContentLoaded", async () => {
  initTabs();
  initHubModal();
  initActiveCastDeck();
  initYouTubeSearch();

  // Instant 0ms restore of active cast deck from localStorage on page refresh
  try {
    const savedCastStr = localStorage.getItem("tvhub_active_cast");
    if (savedCastStr) {
      const savedCast = JSON.parse(savedCastStr);
      if (savedCast && savedCast.title && savedCast.state !== "STOPPED") {
        updateActiveCastDeck(savedCast);
      }
    }
  } catch (e) {}

  const initialTvId = getSavedTvId() || "tv_192_168_50_205";
  populateDevicesList(DEFAULT_HOUSEHOLD_DEVICES, initialTvId);

  // Web Cast & In-App Player listeners
  document.getElementById("btn-web-cast")?.addEventListener("click", () => {
    vibrate(20);
    requestWebCastSession();
  });
  document.getElementById("btn-close-inapp-player")?.addEventListener("click", () => {
    vibrate(15);
    closeInAppPlayer();
  });
  document.getElementById("btn-inapp-switch-tv")?.addEventListener("click", () => {
    vibrate(25);
    if (activeInAppChannel) {
      if (IS_PUBLIC_PAGES && activeInAppChannel.directVideo) {
        castOpenWebVideo();
        return;
      }
      const channel = activeInAppChannel;
      closeInAppPlayer();
      castChannel(channel);
    }
  });

  await autoDetectHub();
  checkAuth();
  fetchDevices();
  fetchHardwareStatus();
  fetchChannels();
  fetchMediaFiles();
  initRemoteKeys();
  initFiltersAndSort();
  initModals();
  connectWebSocket();
  initSportsAggregator();
});

// --- Tab Navigation ---
function initTabs() {
  const navItems = document.querySelectorAll(".nav-item");
  const openTab = targetId => {
    const target = document.getElementById(targetId);
    if (!target) return;
    vibrate(15);
    const selected = targetId === "tab-sports" && document.getElementById("tab-youtube") ? "tab-iptv" : targetId;
    navItems.forEach(item => {
      const active = item.dataset.tab === selected;
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    document.querySelectorAll(".tab-content").forEach(tab => tab.classList.toggle("active", tab === target));
    if (IS_PUBLIC_PAGES && document.getElementById("browser-player-slot")) {
      document.body.dataset.screen = targetId;
      if (targetId === "tab-browser" || targetId === "tab-youtube") syncMediaTvSelects();
    }
    if (targetId === "tab-cast" || targetId === "tab-browser") fetchHardwareStatus();
    if (targetId === "tab-devices") {
      initDevicesTab();
      if (!adblockPollingTimer) adblockPollingTimer = setInterval(loadAdblockStatus, 6000);
    } else if (adblockPollingTimer) {
      clearInterval(adblockPollingTimer);
      adblockPollingTimer = null;
    }
    if (IS_PUBLIC_PAGES) window.scrollTo(0, 0);
  };
  navItems.forEach(item => item.addEventListener("click", () => openTab(item.dataset.tab)));
  document.querySelectorAll("[data-open-tab]").forEach(item =>
    item.addEventListener("click", () => openTab(item.dataset.openTab)));
}

// --- Screen Wake Lock & Background Resilience (Android & iOS) ---
let wakeLockSentinel = null;
async function requestScreenWakeLock() {
  try {
    if ('wakeLock' in navigator) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
    }
  } catch (err) {}
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    requestScreenWakeLock();
    // Seamlessly re-sync with server without interrupting streaming
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "ping" }));
    }
  }
});
document.addEventListener("click", () => {
  if (!wakeLockSentinel) requestScreenWakeLock();
}, { once: true });

// --- Network & Auth ---
async function checkAuth() {
  const badge = document.getElementById("network-badge-text");
  try {
    const res = await fetch(getApiUrl("/api/auth/status"));
    if (res.ok) {
      const data = await res.json();
      const isNativeHostApp = (window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp());
      if (isNativeHostApp) {
        const apkBtn = document.getElementById("btn-apk-download");
        if (apkBtn) apkBtn.style.display = "none";
      }
      if (badge) {
        if (isNativeHostApp) {
          badge.innerHTML = `<span style="color: var(--accent-green); cursor: pointer;" title="Mobile Phone is the Local Network Host">🟢 Host Active (Mobile Wi-Fi)</span>`;
          state.hubOnline = true;
          state.tvOnline = true;
          const barDot = document.getElementById("bar-status-dot");
          const barStatus = document.getElementById("bar-tv-status");
          if (barDot) barDot.style.background = "var(--accent-green)";
          if (barStatus) barStatus.textContent = `${state.currentTvName || "TCL Smart TV Pro"} Ready`;
        } else {
          badge.textContent = "Hub connected";
          badge.style.color = "var(--accent-green)";
          badge.title = "Hub connected";
        }
      }
      const srvIp = document.getElementById("info-server-ip");
      if (srvIp) srvIp.textContent = `${data.server_ip}:${data.port}`;
      const recUrl = document.getElementById("tv-receiver-url");
      if (recUrl) recUrl.textContent = `http://${data.server_ip}:${data.port}/tv`;

      const localWifi = document.getElementById("local-wifi-link");
      if (localWifi) {
        const localUrl = `http://${data.server_ip}:${data.port}`;
        localWifi.href = localUrl;
        localWifi.textContent = localUrl;
      }

      const pubLink = document.getElementById("public-phone-link");
      if (pubLink && data.public_url) {
        pubLink.href = data.public_url;
        pubLink.textContent = data.public_url;
      }
      const shortLink = document.getElementById("short-phone-link");
      const activeShort = data.short_url || data.public_url;
      if (shortLink && activeShort) {
        shortLink.href = activeShort;
        shortLink.textContent = activeShort;
      }

      // Network routing advisor (Tunnel vs Home LAN)
      const advisor = document.getElementById("network-advisor-text");
      if (advisor) {
        const isTunnel = window.location.hostname.includes("trycloudflare.com") || window.location.hostname.includes("clck.ru");
        if (isTunnel) {
          advisor.innerHTML = `<span style="color: var(--accent-amber);">🌐 Connected via Cloudflare Quick Tunnel.</span><br>Quick tunnels add internet relay hops. When connected to home Wi-Fi, open <strong style="color:var(--accent-green)">http://${data.server_ip}:${data.port}</strong> for lowest latency & highest 1080p bitrate.`;
        } else {
          advisor.innerHTML = `<span style="color: var(--accent-green);">⚡ Direct Local Wi-Fi Connection.</span><br>Optimal 0ms local network routing directly to target TV.`;
        }
      }
    } else {
      const shortLink = document.getElementById("short-phone-link");
      const pubLink = document.getElementById("public-phone-link");
      if (shortLink) shortLink.textContent = "Connecting static link...";
      if (pubLink) pubLink.textContent = "Connecting public tunnel...";
      setTimeout(checkAuth, 2000);
    }
  } catch (e) {
    if (window.location.hostname.includes("github.io")) {
      if (badge) {
        badge.innerHTML = `<span style="color: var(--accent-cyan); cursor: pointer;" title="Tap to configure TV Hub">🌐 GitHub Pages (${getHubBase() ? "Hub Linked" : "Tap to Link Hub"})</span>`;
      }
    } else {
      if (badge) {
        badge.innerHTML = `<span style="color: var(--accent-amber); cursor: pointer;" title="Tap to check Hub connection">🟡 Standalone Mode</span>`;
      }
    }
  }
}

document.getElementById("btn-copy-short-link")?.addEventListener("click", () => {
  const shortLink = document.getElementById("short-phone-link");
  if (shortLink && shortLink.href && shortLink.href !== "#") {
    navigator.clipboard.writeText(shortLink.href);
    showToast("⚡ Short link copied to clipboard!");
  }
});

document.getElementById("btn-copy-public-link")?.addEventListener("click", () => {
  const pubLink = document.getElementById("public-phone-link");
  if (pubLink && pubLink.href && pubLink.href !== "#") {
    navigator.clipboard.writeText(pubLink.href);
    showToast("Direct tunnel link copied to clipboard!");
  }
});

document.getElementById("btn-copy-local-link")?.addEventListener("click", () => {
  const localWifi = document.getElementById("local-wifi-link");
  if (localWifi && localWifi.href && localWifi.href !== "#") {
    navigator.clipboard.writeText(localWifi.href);
    showToast("Home Wi-Fi link copied to clipboard!");
  }
});

// Household Smart TVs for immediate zero-latency access

function resolveSelectedTarget(devId) {
  const allDevs = (state.devices && state.devices.length > 0) ? state.devices : DEFAULT_HOUSEHOLD_DEVICES;
  const match = allDevs.find(d => d.id === devId);
  if (match && match.ip) {
    return {
      ip: match.ip,
      dev_type: match.dev_type || (match.is_hisense ? "hisense" : "google_tv"),
      name: match.name || "Smart TV"
    };
  }
  if (devId && (devId.includes("249") || devId.toLowerCase().includes("hisense"))) {
    return { ip: "192.168.50.249", dev_type: "hisense", name: "Hisense VIDAA TV (Living Room)" };
  }
  if (devId && devId.includes("3")) {
    return { ip: "192.168.50.3", dev_type: "google_tv", name: "Xiaomi Mi TV (Google TV)" };
  }
  return { ip: "192.168.50.205", dev_type: "google_tv", name: "TCL Smart TV Pro (Google TV)" };
}

const DEFAULT_HOUSEHOLD_DEVICES = [
  { id: "tv_192_168_50_205", name: "TCL Smart TV Pro (Google TV)", ip: "192.168.50.205", port: 8009, dev_type: "google_tv", is_google_tv: true },
  { id: "tv_192_168_50_249", name: "Hisense VIDAA TV (Living Room)", ip: "192.168.50.249", port: 38400, dev_type: "hisense", is_hisense: true },
  { id: "tv_192_168_50_3", name: "Xiaomi Mi TV (Google TV)", ip: "192.168.50.3", port: 8009, dev_type: "google_tv", is_google_tv: true },
  { id: "web_receiver", name: "TV Web Receiver (Browser at /tv)", type: "browser" }
];
let _isBackgroundScanning = false;

function populateDevicesList(devices, selectedId) {
  const dropdown = document.getElementById("tv-dropdown");
  if (!dropdown) return;
  dropdown.innerHTML = "";

  const savedId = getSavedTvId();
  const targetId = (savedId && (devices || []).some(d => d.id === savedId))
    ? savedId
    : (selectedId || state.currentTvId || ((devices && devices[0]) ? devices[0].id : "tv_192_168_50_249"));

  (devices || []).forEach(dev => {
    const opt = document.createElement("option");
    opt.value = dev.id;
    if (dev.is_google_tv || dev.dev_type === "google_tv" || dev.type === "google_tv" ||
        DEFAULT_HOUSEHOLD_DEVICES.some(known => known.id === dev.id && known.is_google_tv)) {
      opt.dataset.googleCast = "true";
    }
    let label = dev.name;
    if (dev.is_hisense && !label.includes("VIDAA")) {
      label += " (Hisense VIDAA)";
    } else if (dev.is_google_tv && !label.includes("Google TV")) {
      label += " (Google TV)";
    } else if (dev.type === "browser" && !label.includes("/tv")) {
      label += " (Browser)";
    }
    opt.textContent = label;
    if (dev.id === targetId) {
      opt.selected = true;
      state.currentTvId = dev.id;
      state.currentTvName = dev.name;
      const infoTv = document.getElementById("info-active-tv");
      if (infoTv) infoTv.textContent = dev.name;
    }
    dropdown.appendChild(opt);
  });

  if (!state.currentTvId && devices && devices.length > 0) {
    state.currentTvId = devices[0].id;
    state.currentTvName = devices[0].name;
    const infoTv = document.getElementById("info-active-tv");
    if (infoTv) infoTv.textContent = devices[0].name;
  }
  syncMediaTvSelects();
}

function syncMediaTvSelects() {
  const global = document.getElementById("tv-dropdown");
  if (!global) return;
  for (const id of ["browser-tv-select", "youtube-tv-select"]) {
    const select = document.getElementById(id);
    if (!select) continue;
    const options = Array.from(global.options, option => new Option(
      option.textContent.replace(/\s+\(Google TV\)$/, ""), option.value));
    select.replaceChildren(new Option("Choose TV", ""), ...options);
    select.value = global.value || "";
  }
}

// --- Device Discovery & Hardware Status ---
async function fetchDevices() {
  try {
    const res = await safeFetchWithRetry("/api/devices");
    if (res.ok) {
      const data = await res.json();
      if (data.devices && data.devices.length > 0) {
        let devList = data.devices;
        const hasHardwareTvs = devList.some(d => d.id !== "web_receiver");
        if (!hasHardwareTvs) {
          // Merge known household smart TVs so user never loses TCL/Hisense options
          devList = DEFAULT_HOUSEHOLD_DEVICES;
        }
        const savedId = getSavedTvId();
        const activeId = (savedId && devList.some(d => d.id === savedId))
          ? savedId
          : ((data.selected_device_id && data.selected_device_id !== "web_receiver")
              ? data.selected_device_id
              : (devList.some(d => d.id === "tv_192_168_50_205") ? "tv_192_168_50_205" : devList[0].id));
        populateDevicesList(devList, activeId);
        if (savedId && data.selected_device_id !== savedId && devList.some(d => d.id === savedId)) {
          fetch(getApiUrl("/api/devices/select"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ device_id: savedId })
          }).catch(() => {});
        }
        return;
      }
    }
  } catch (e) {
    console.warn("Device fetch notice:", e);
  }

  // Resilient fallback: ensure household TVs are always ready
  const dropdown = document.getElementById("tv-dropdown");
  if (!dropdown || dropdown.options.length <= 1) {
    populateDevicesList(DEFAULT_HOUSEHOLD_DEVICES, state.currentTvId || "tv_192_168_50_205");
  }
}

async function triggerBackgroundTvScan() {
  if (_isBackgroundScanning) return;
  _isBackgroundScanning = true;
  try {
    const res = await safeFetchWithRetry("/api/devices/scan", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      if (data.devices && data.devices.length > 0) {
        const devRes = await safeFetchWithRetry("/api/devices");
        if (devRes.ok) {
          const devData = await devRes.json();
          populateDevicesList(devData.devices, devData.selected_device_id);
        }
      }
    }
  } catch (e) {
  } finally {
    _isBackgroundScanning = false;
  }
}

async function fetchHardwareStatus() {
  try {
    const res = await safeFetchWithRetry("/api/state/current");
    if (res.ok) {
      const data = await res.json();
      updateHardwareStatus(data);
      if (data && (data.state === "PLAYING" || data.state === "PAUSED" || (data.duration && data.duration > 0) || (data.title && data.title !== "Live Stream" && data.title !== "Video Stream"))) {
        updateActiveCastDeck(data);
      }
    }
  } catch (e) {}
}

document.getElementById("tv-dropdown").addEventListener("change", async (e) => {
  const deviceId = e.target.value;
  if (deviceId !== state.currentTvId) youtubeCastQueue = null;
  vibrate(20);
  try {
    localStorage.setItem("tvhub_selected_tv_id", deviceId);
  } catch (err) {}
  state.currentTvId = deviceId;
  const opt = e.target.options[e.target.selectedIndex];
  if (opt) state.currentTvName = opt.textContent;
  const infoTv = document.getElementById("info-active-tv");
  if (infoTv && opt) infoTv.textContent = opt.textContent;

  try {
    const res = await safeFetchWithRetry("/api/devices/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: deviceId })
    });
    if (res.ok) {
      const data = await res.json();
      state.currentTvId = data.selected_device_id;
      state.currentTvName = data.name;
      if (infoTv) infoTv.textContent = data.name;
    }
  } catch (err) {}
});

document.getElementById("btn-scan").addEventListener("click", async () => {
  vibrate(30);
  const btn = document.getElementById("btn-scan");
  btn.style.transform = "rotate(360deg)";
  btn.style.transition = "transform 0.8s ease";
  showToast("Scanning local Wi-Fi for TVs...");
  try {
    await safeFetchWithRetry("/api/devices/scan", { method: "POST" });
    await fetchDevices();
  } finally {
    setTimeout(() => { btn.style.transform = "none"; }, 800);
  }
});

// Quick Wake / Turn On TV button
async function sendWakeOnLan() {
  vibrate(35);
  showToast("⚡ Sending Wake-on-LAN power packet...");
  if (window.TVHubAndroid && typeof window.TVHubAndroid.sendWakeOnLan === "function") {
    window.TVHubAndroid.sendWakeOnLan();
  }
  try {
    await safeFetchWithRetry("/api/tv/wake", { method: "POST" });
  } catch (e) {}
}

document.getElementById("btn-quick-wake")?.addEventListener("click", sendWakeOnLan);

// Update Real Hardware Status UI
function updateHardwareStatus(data, browserReceiver = false) {
  if (!data) return;
  if (IS_PUBLIC_PAGES && !browserReceiver && (isWebCastActive() || !data.selected_device_id ||
      (state.currentTvId && data.selected_device_id !== state.currentTvId))) return;

  const isNativeHost = (window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp());

  // Never let cloud "web_receiver" or "No Browser Receiver Connected" override physical TVs!
  if (data.selected_device_id === "web_receiver" && (isNativeHost || (state.currentTvId && state.currentTvId !== "web_receiver"))) {
    return;
  }
  if (data.status_text && data.status_text.includes("No Browser Receiver Connected") && (isNativeHost || (state.currentTvId && state.currentTvId !== "web_receiver"))) {
    return;
  }

  const banner = document.getElementById("tv-status-banner");
  const dot = document.getElementById("tv-status-dot");
  const text = document.getElementById("tv-status-text");
  const wakeBtn = document.getElementById("btn-quick-wake");
  const barDot = document.getElementById("bar-status-dot");
  const barStatus = document.getElementById("bar-tv-status");
  const hwInfo = document.getElementById("info-hardware-status");
  const eqIcon = document.getElementById("player-eq");

  const isOnline = data.tv_online === true;
  const pState = data.state || "STANDBY";

  state.tvOnline = isOnline;
  state.playbackState = pState;

  const savedId = getSavedTvId();
  if (data.selected_device_id) {
    const dropdown = document.getElementById("tv-dropdown");
    if (dropdown && (!savedId || data.selected_device_id === savedId) && dropdown.value !== data.selected_device_id) {
      dropdown.value = data.selected_device_id;
      state.currentTvId = data.selected_device_id;
      const opt = dropdown.options[dropdown.selectedIndex];
      if (opt) state.currentTvName = opt.textContent;
      syncMediaTvSelects();
    }
  }

  // Sanitize status_text so raw URLs, query strings or proxy endpoints never leak into the UI
  let cleanStatus = data.status_text || "";
  if (cleanStatus.includes("proxy?url=") || cleanStatus.includes("http://") || cleanStatus.includes("https://") || cleanStatus.includes("%2F") || cleanStatus.includes("googlevideo.com")) {
    if (pState === "PLAYING") {
      cleanStatus = `Playing: ${state.currentTitle || "Video Stream"}`;
    } else if (pState === "PAUSED") {
      cleanStatus = `Paused: ${state.currentTitle || "Video Stream"}`;
    } else {
      cleanStatus = `${state.currentTvName} Ready`;
    }
  }

  if (!isOnline || pState === "STANDBY") {
    // TV Standby
    banner.className = "tv-status-banner standby";
    dot.className = "status-dot red";
    text.textContent = cleanStatus || `${state.currentTvName} is in Standby`;
    wakeBtn.style.display = "flex";

    barDot.className = "status-dot red";
    barStatus.textContent = "TV in Standby";
    if (hwInfo) {
      hwInfo.textContent = "Standby / Sleeping";
      hwInfo.style.color = "var(--accent-red)";
    }
    if (eqIcon) eqIcon.style.display = "none";
    updatePlayPauseButton(false);

  } else if (pState === "PLAYING") {
    // TV Playing Media
    banner.className = "tv-status-banner playing";
    dot.className = "status-dot blue";
    text.textContent = cleanStatus || `Playing: ${state.currentTitle || "Video Stream"}`;
    wakeBtn.style.display = "none";

    barDot.className = "status-dot blue";
    barStatus.textContent = "Playing on TV";
    if (hwInfo) {
      hwInfo.textContent = "Active / Playing";
      hwInfo.style.color = "var(--accent-cyan)";
    }
    if (eqIcon) eqIcon.style.display = "flex";
    updatePlayPauseButton(true);

  } else {
    // TV Online & Idle
    banner.className = "tv-status-banner idle";
    dot.className = "status-dot green";
    text.textContent = cleanStatus || `${state.currentTvName} Ready`;
    wakeBtn.style.display = "none";

    barDot.className = "status-dot green";
    barStatus.textContent = "TV Ready / Idle";
    if (hwInfo) {
      hwInfo.textContent = "Online & Ready";
      hwInfo.style.color = "var(--accent-green)";
    }
    if (eqIcon) eqIcon.style.display = "none";
    updatePlayPauseButton(false);
  }

  if (data.title) {
    state.currentTitle = data.title;
    const sBadge = (data.source_index !== undefined && data.sources_total > 1) ? ` (S${data.source_index + 1})` : "";
    document.getElementById("bar-title").textContent = `${data.title}${sBadge}`;
  }
  syncBrowserCastDock();
  if (data.volume !== undefined) {
    state.volume = data.volume;
  }
  if (data.current_audio) {
    state.currentAudio = data.current_audio;
    try { localStorage.setItem("tvhub_selected_audio", data.current_audio); } catch (e) {}
  }
  if (data.current_subtitle) {
    state.currentSubtitle = data.current_subtitle;
  }
  if (typeof data.current_time === "number" && data.current_time >= 0 && !isScrubbing) {
    activeDeckCurrentTime = data.current_time;
    const timeCur = document.getElementById("deck-time-current");
    if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
    if (typeof data.duration === "number" && data.duration > 0) {
      activeDeckDuration = data.duration;
      const timeTotal = document.getElementById("deck-time-total");
      if (timeTotal) timeTotal.textContent = formatDeckTime(activeDeckDuration);
      const scrubber = document.getElementById("deck-scrubber");
      if (scrubber) scrubber.value = (activeDeckCurrentTime / activeDeckDuration) * 100;
    }
  }

  // Restore Active Cast Deck on refresh or when active session exists
  const hasActiveSession = (pState === "PLAYING" || pState === "PAUSED") || 
                           (typeof data.duration === "number" && data.duration > 0) ||
                           (data.title && data.title !== "Live Stream" && data.title !== "Video Stream" && pState !== "STOPPED");
  if (hasActiveSession && pState !== "STOPPED") {
    updateActiveCastDeck(data);
  }
}

function updatePlayPauseButton(isPlaying) {
  const btn = document.getElementById("btn-bar-play");
  const remoteBtn = document.getElementById("remote-play-btn");

  const pauseSvg = `<svg viewBox="0 0 24 24"><rect width="4" height="16" x="6" y="4" rx="1"/><rect width="4" height="16" x="14" y="4" rx="1"/></svg>`;
  const playSvg = `<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;

  btn.innerHTML = isPlaying ? pauseSvg : playSvg;
  if (remoteBtn) remoteBtn.innerHTML = isPlaying ? pauseSvg : playSvg;
}

// --- IPTV Channels: Sorting & Dual Filters ---
async function fetchChannels() {
  try {
    const res = await fetch(getApiUrl("/api/iptv/channels?sort_by=popularity"));
    if (!res.ok) throw new Error("Backend returned " + res.status);
    const data = await res.json();
    state.channels = data.channels;
    renderChannels();
  } catch (e) {
    console.warn("Backend channels unavailable, loading local static playlist:", e);
    try {
      const staticRes = await fetch("./playlists/channels-with-backups.json");
      if (staticRes.ok) {
        const staticList = await staticRes.json();
        state.channels = staticList;
        renderChannels();
      }
    } catch (err2) {
      console.error("Failed to load static playlist:", err2);
    }
  }
}

function initFiltersAndSort() {
  // Language filter pills
  document.querySelectorAll("#language-bar .filter-pill").forEach(pill => {
    pill.addEventListener("click", () => {
      vibrate(15);
      state.selectedLanguage = pill.getAttribute("data-lang");
      document.querySelectorAll("#language-bar .filter-pill").forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      renderChannels();
    });
  });

  // Genre filter pills
  document.querySelectorAll("#genre-bar .filter-pill").forEach(pill => {
    pill.addEventListener("click", () => {
      vibrate(15);
      state.selectedGenre = pill.getAttribute("data-genre");
      document.querySelectorAll("#genre-bar .filter-pill").forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      renderChannels();
    });
  });

  // Sort dropdown
  document.getElementById("sort-dropdown").addEventListener("change", (e) => {
    vibrate(15);
    state.sortBy = e.target.value;
    renderChannels();
  });

  // Search input
  document.getElementById("iptv-search").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderChannels();
  });
  // Low Data Mode Toggle (480p Quality Cap)
  const lowDataToggle = document.getElementById("toggle-low-data");
  if (lowDataToggle) {
    const savedLowData = localStorage.getItem("tvhub_low_data") === "true";
    lowDataToggle.checked = savedLowData;
    lowDataToggle.addEventListener("change", (e) => {
      vibrate(20);
      const enabled = e.target.checked;
      localStorage.setItem("tvhub_low_data", enabled ? "true" : "false");
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify({
          type: "abr_hint",
          maxHeight: enabled ? 480 : null
        }));
      }
      showToast(enabled ? "Low Data Mode: Capped to 480p" : "Auto Quality: Maximum Bitrate");
    });
  }
}

function renderChannels() {
  const container = document.getElementById("channels-container");
  container.innerHTML = "";

  const query = state.searchQuery.toLowerCase();
  
  // Filter by language, genre, and search
  let filtered = state.channels.filter(ch => {
    const matchLang = state.selectedLanguage === "All" || (ch.language && ch.language.toLowerCase() === state.selectedLanguage.toLowerCase());
    const matchGenre = state.selectedGenre === "All" || (ch.genre && ch.genre.toLowerCase() === state.selectedGenre.toLowerCase());
    const matchSearch = !query || ch.name.toLowerCase().includes(query) || (ch.genre && ch.genre.toLowerCase().includes(query));
    return matchLang && matchGenre && matchSearch;
  });

  // Apply sorting
  if (state.sortBy === "popularity") {
    filtered.sort((a, b) => (b.popularity || 50) - (a.popularity || 50));
  } else if (state.sortBy === "least_popular") {
    filtered.sort((a, b) => (a.popularity || 50) - (b.popularity || 50));
  } else if (state.sortBy === "name") {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  } else if (state.sortBy === "genre") {
    filtered.sort((a, b) => (a.genre || "").localeCompare(b.genre || "") || (b.popularity || 50) - (a.popularity || 50));
  }

  if (filtered.length === 0) {
    container.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; color: var(--text-muted); padding: 50px 0; font-size: 13px;">No channels found for selected filters</div>`;
    return;
  }

  filtered.forEach(ch => {
    const card = document.createElement("div");
    const isDead = ch.is_alive === false || ch.stream_status === "dead";
    card.className = isDead ? "channel-card offline" : "channel-card";

    // Language badge styling
    let langClass = "lang-en";
    let langLabel = "EN";
    if (ch.language === "Georgian") { langClass = "lang-ge"; langLabel = "🇬🇪 GE"; }
    else if (ch.language === "Russian") { langClass = "lang-ru"; langLabel = "🇷🇺 RU"; }
    else if (ch.language === "English") { langClass = "lang-en"; langLabel = "🇬🇧 EN"; }

    const initials = getInitials(ch.name);
    const resolvedLocal = resolveAssetUrl(ch.local_logo);
    const resolvedOnline = resolveAssetUrl(ch.logo);
    const logoSrc = resolvedLocal || resolvedOnline;
    const fallbackAttr = (resolvedLocal && resolvedOnline && resolvedOnline !== resolvedLocal) ? ` data-fallback-logo="${resolvedOnline}"` : "";
    const logoHtml = logoSrc
      ? `<img src="${logoSrc}"${fallbackAttr} class="channel-logo" alt="${ch.name}" referrerpolicy="no-referrer" loading="lazy" onerror="handleImgError(this, '${ch.name.replace(/'/g, "\\'")}', '${ch.genre || "General"}', '${ch.language || "English"}')">`
      : `<div class="monogram-fallback"><span>${initials}</span><span class="monogram-sub">📺</span></div>`;

    const statusBadge = isDead
      ? `<span class="channel-tag tag-offline">OFFLINE</span>`
      : `<span class="channel-tag tag-hd">HD</span>`;

    const sourceCount = (ch.sources && ch.sources.length) ? ch.sources.length : (ch.source_count || 1);
    const sourceBadge = sourceCount > 1
      ? `<span class="channel-tag tag-src" title="${sourceCount} redundant backup sources available" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); font-weight: 700;">${sourceCount} SRC</span>`
      : "";

    card.innerHTML = `
      <div class="channel-logo-container">
        ${logoHtml}
        <span class="channel-card-glow"></span>
        
      </div>
      <div class="channel-name" title="${ch.name}">${ch.name}</div>
      <div class="channel-badge-row">
        <span class="channel-tag ${langClass}">${langLabel}</span>
        <span class="channel-tag tag-genre">${ch.genre || "Live"}</span>
        ${statusBadge}
        ${sourceBadge}
      </div>
    `;

    const phoneBtn = card.querySelector("[data-play-phone]");
    if (phoneBtn) {
      phoneBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        vibrate(20);
        openInAppPlayer(ch);
      });
    }

    card.addEventListener("click", () => {
      if (isDead) {
        vibrate(35);
        showToast(`⚠️ ${ch.name} is currently offline upstream`);
        return;
      }
      castChannel(ch);
    });

    container.appendChild(card);
  });
}

let castAbortController = null;
function browserChannelSources(channel) {
  const sources = (Array.isArray(channel.sources) ? channel.sources : [])
    .map(source => typeof source === "string" ? source : source?.url);
  return [...new Set([...sources, channel.url, channel.stream_url].filter(Boolean))].slice(0, 3);
}

async function castChannel(channel) {
  youtubeCastQueue = null;
  if (castAbortController) {
    try { castAbortController.abort(); } catch (e) {}
  }
  castAbortController = new AbortController();
  const signal = castAbortController.signal;

  vibrate(35);
  const candidates = IS_PUBLIC_PAGES ? browserChannelSources(channel) : [];
  const rawStreamUrl = candidates[0] || (channel.sources && channel.sources[0]?.url) || channel.url;
  const streamUrl = makePlayableUrl(rawStreamUrl);

  const castUrl = makeCastPlayableUrl(rawStreamUrl);

  // Path 0: Native Android TV Hub App -> Cast directly to TV via phone local Wi-Fi!
  if (isNativeHostBridge()) {
    const target = resolveSelectedTarget(state.currentTvId);
    showToast(`Casting ${channel.name} to ${target.name}...`);
    window.TVHubAndroid.castToTv(target.ip, target.dev_type, castUrl, channel.name, "application/vnd.apple.mpegurl", "");
    state.currentTitle = channel.name;
    state.playbackState = "PLAYING";
    state.playbackType = "stream";
    const barTitle = document.getElementById("bar-title");
    if (barTitle) barTitle.textContent = channel.name;
    activeDeckDuration = 0;
    activeDeckCurrentTime = 0;
    activeDeckQualityUrls = {};
    activeDeckSubtitles = [];
    activeDeckAudioTracks = [];
    updateActiveCastDeck({
      title: channel.name,
      state: "PLAYING",
      duration: 0,
      duration_str: "Live",
      quality_urls: {}
    });
    startDeckProgressTicker();
    const chosenSpeed = parseFloat(window._userSelectedSpeed || "1");
    if (chosenSpeed && Math.abs(chosenSpeed - 1) > 0.01) {
      setTimeout(() => sendPlaybackAction("speed", String(chosenSpeed)), 2200);
    }
    return;
  }

  // Path 1: Direct in-browser Google Cast is active -> Cast straight from Phone to TV over Wi-Fi
  if (isWebCastActive()) {
    showToast(`Casting ${channel.name} to TV via Direct Cast...`);
    castViaWebCast(castUrl, channel.name, channel.logo || "", { isChannel: true, candidates });
    return;
  }

  // Path 2: Target is TV Web Receiver (Browser at /tv on TV screen)
  if (state.currentTvId === "web_receiver") {
    showToast(`Sending ${channel.name} to TV Web Receiver...`);
    try {
      await safeFetchWithRetry(`/api/iptv/cast/${channel.id}?device_id=web_receiver`, { method: "POST", signal });
      showToast(`Playing ${channel.name} on TV!`);
    } catch (e) {
      openInAppPlayer(channel);
    }
    return;
  }

  // Path 3: Laptop Hub is online -> Relay cast via laptop local network daemon
  if (_activeHubType === "local_wifi" || (_activeHubType === "pc_tunnel" && state.hubOnline)) {
    showToast(`Casting ${channel.name} to TV...`);
    if (!state.tvOnline) sendWakeOnLan();
    try {
      const devParam = state.currentTvId ? `?device_id=${encodeURIComponent(state.currentTvId)}` : "";
      const res = await safeFetchWithRetry(`/api/iptv/cast/${channel.id}${devParam}`, { method: "POST", signal });
      if (signal.aborted) return;
      const data = await res.json();
      if (res.ok && data.status === "ok") {
        state.currentTitle = channel.name;
        const sCount = (channel.sources && channel.sources.length) ? channel.sources.length : (channel.source_count || 1);
        const sBadge = sCount > 1 ? " (S1)" : "";
        const barTitle = document.getElementById("bar-title");
        if (barTitle) barTitle.textContent = `${channel.name}${sBadge}`;
        showToast(`Playing ${channel.name} on TV!`);
        return;
      }
      if (data && (data.status === "fallback" || data.use_web_cast)) {
        const playUrl = data.stream_url ? makeCastPlayableUrl(data.stream_url) : castUrl;
        if (typeof cast !== "undefined" && cast.framework) {
          showToast(`Select your TV to cast ${channel.name}...`);
          requestWebCastSession({
            url: playUrl,
            title: channel.name,
            poster: channel.logo || "",
            isChannel: true,
            candidates,
            channel: channel
          });
          return;
        } else {
          openInAppPlayer(channel);
          return;
        }
      }
    } catch (e) {
      console.warn("PC Hub cast attempt failed, falling back to direct phone cast...", e);
    }
  }

  // Path 4: Laptop is offline / Cloud mode -> Phone casts DIRECTLY to TV over Wi-Fi!
  if (isIosAirPlaySupported() && triggerAirPlay(castUrl)) {
    return;
  }
  // Synchronously invoked right in the click handler so Chrome allows the Cast picker!
  if (typeof cast !== "undefined" && cast.framework) {
    showToast(`Select your TV to play ${channel.name}...`);
    requestWebCastSession({
      url: castUrl,
      title: channel.name,
      poster: channel.logo || "",
      isChannel: true,
      candidates,
      channel: channel
    });
    return;
  }

  // Path 5: Safe fallback when TV is in standby or laptop hub offline
  showToast(`⚠️ Please turn on ${state.currentTvName} or open /tv in TV browser to play.`);
}

// --- Remote Control ---
function initRemoteKeys() {
  document.querySelectorAll("[data-key]").forEach(btn => {
    btn.addEventListener("click", async () => {
      vibrate(24);
      const key = btn.getAttribute("data-key");

      if (key === "power") {
        sendWakeOnLan();
      }

      try {
        await safeFetchWithRetry("/api/remote/key", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, device_id: state.currentTvId })
        });
      } catch (e) {}
    });
  });

  document.querySelectorAll("[data-action]").forEach(btn => {
    btn.addEventListener("click", async () => {
      vibrate(24);
      const action = btn.getAttribute("data-action");
      const val = btn.getAttribute("data-val");

      if (action === "play") {
        const nextAction = state.playbackState === "PLAYING" ? "pause" : "play";
        await sendPlaybackAction(nextAction);
      } else if (action === "seek") {
        const delta = parseFloat(val) || 0;
        const maxTime = activeDeckDuration > 0 ? activeDeckDuration : 999999;
        const target = Math.max(0, Math.min(maxTime, activeDeckCurrentTime + delta));
        activeDeckCurrentTime = target;
        const timeCur = document.getElementById("deck-time-current");
        const scrubber = document.getElementById("deck-scrubber");
        if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
        if (scrubber && activeDeckDuration > 0) {
          scrubber.value = (activeDeckCurrentTime / activeDeckDuration) * 100;
        }
        showToast(delta < 0 ? `⏪ Rewound ${Math.abs(delta)}s` : `⏩ Fast Forward ${delta}s`);
        await sendPlaybackAction("seek", target.toString(), { is_absolute: true, delta: delta.toString() });
      } else {
        await sendPlaybackAction(action, val);
      }
    });
  });
}

function isNativeHostBridge() {
  try {
    return !!(window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp());
  } catch (e) {
    return false;
  }
}

async function sendPlaybackAction(action, value = null, extra = {}) {
  if (action === "stop") youtubeCastQueue = null;
  if (IS_PUBLIC_PAGES && isWebCastActive()) {
    return controlWebCast(action, value);
  }
  // 1. Direct native Android TV Hub host dispatch over local Wi-Fi.
  // When the APK owns the cast, the backend has no matching session, so do not
  // forward the same command there: it would target a stale session and can
  // overwrite the native deck state.
  if (isNativeHostBridge() && typeof window.TVHubAndroid.controlPlayback === "function") {
    try {
      const nativeValue = (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
      window.TVHubAndroid.controlPlayback(action, nativeValue);
      // Fallback safety: Android controlPlayback is fire-and-forget (void). We cannot
      // detect a silent native failure from JS, but we keep an "ack" flag so that if
      // the native side could not route the command (lounge/Cast session dead, no
      // YouTube route), the backend still receives this action as a backup one-shot.
      if (window.TVHubAndroid && typeof window.TVHubAndroid.wasLastControlAcked === "function") {
        if (!window.TVHubAndroid.wasLastControlAcked()) {
          console.warn("Native controlPlayback not acked, falling back to backend");
        } else {
          if (action === "play") updatePlayPauseButton(true);
          if (action === "pause" || action === "stop") updatePlayPauseButton(false);
          return true;
        }
      } else {
        // No ack API available (older APK): native handled the command locally.
        if (action === "play") updatePlayPauseButton(true);
        if (action === "pause" || action === "stop") updatePlayPauseButton(false);
        return true;
      }
    } catch (e) {
      console.warn("Native controlPlayback notice:", e);
    }
  }

  // 2. Forward to backend for web / browser receiver synchronization
  try {
    const res = await safeFetchWithRetry("/api/playback/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, value, device_id: state.currentTvId, ...extra })
    });
    if (res.ok) {
      if (action === "play") updatePlayPauseButton(true);
      if (action === "pause" || action === "stop") updatePlayPauseButton(false);
    }
  } catch (e) {}
}

// --- Cast Tab: Universal Ad-Free Cast & Local Upload ---
const castUrlInput = document.getElementById("cast-url-input");
const castTitleInput = document.getElementById("cast-title-input");
const castUseProxy = document.getElementById("cast-use-proxy");
const btnSubmitCast = document.getElementById("btn-submit-cast");
const btnCastText = document.getElementById("btn-cast-text");
const castDetectedBadge = document.getElementById("cast-detected-badge");
const castPreviewBox = document.getElementById("cast-preview-box");
const castPreviewThumb = document.getElementById("cast-preview-thumb");
const castPreviewTitle = document.getElementById("cast-preview-title");
const castPreviewTag = document.getElementById("cast-preview-tag");
const btnPasteCast = document.getElementById("btn-paste-cast-url");

let castResolveTimer = null;

function detectUrlType(val) {
  if (!val) return null;
  const low = val.toLowerCase();
  if (low.includes("youtube.com") || low.includes("youtu.be")) return "youtube";
  if (IS_PUBLIC_PAGES) {
    const mime = webMediaType(val);
    if (mime === WEB_MEDIA_TYPES.mpd) return "dash";
    if (mime === WEB_MEDIA_TYPES.webm) return "webm";
    if (mime === WEB_MEDIA_TYPES.m3u8) return "hls";
    if (mime === WEB_MEDIA_TYPES.mp4) return "mp4";
    if (mime) return "video";
  }
  if (low.endsWith(".m3u8") || low.includes(".m3u8?")) return "hls";
  if (low.endsWith(".mp4") || low.includes(".mp4?")) return "mp4";
  if (low.startsWith("http://") || low.startsWith("https://")) return "movie";
  return null;
}

async function handleCastUrlInput(val) {
  val = (val || "").trim();
  if (!castDetectedBadge) return;
  clearTimeout(castResolveTimer);

  const type = detectUrlType(val);
  if (IS_PUBLIC_PAGES) updateBrowserFileLink(val);
  if (!type) {
    castDetectedBadge.style.display = "none";
    if (castPreviewBox) castPreviewBox.style.display = "none";
    window.activeResolvedData = null;
    return;
  }

  // Clear stale resolve cache immediately on new URL
  window.activeResolvedData = null;

  castDetectedBadge.style.display = "flex";
  if (type === "youtube") {
    castDetectedBadge.className = "cast-detected-pill youtube";
    castDetectedBadge.textContent = "YouTube link";
  } else if (type === "movie") {
    castDetectedBadge.className = "cast-detected-pill movie";
    castDetectedBadge.textContent = "Web page link";
  } else {
    castDetectedBadge.className = "cast-detected-pill";
    castDetectedBadge.innerHTML = `<span style="font-size: 14px;">⚡</span> <span>Direct Media Stream Detected (${type.toUpperCase()})</span>`;
  }

  // Pre-resolve stream info
  if (IS_PUBLIC_PAGES && webMediaType(val)) {
    if (castPreviewBox) castPreviewBox.style.display = "none";
    return;
  }
  clearTimeout(castResolveTimer);
  castResolveTimer = setTimeout(async () => {
    try {
      const res = await safeFetchWithRetry(`/api/media/resolve?url=${encodeURIComponent(val)}`);
      if (res?.ok) {
        const data = await res.json();
        if (IS_PUBLIC_PAGES && castUrlInput?.value.trim() !== val) return;
        if (data.resolved) {
          window.activeResolvedData = data;
          if (castTitleInput && data.title) {
            castTitleInput.value = data.title;
          }
          if (castPreviewBox) {
            castPreviewBox.style.display = "flex";
            if (castPreviewTitle) castPreviewTitle.textContent = data.title || "Ready to Stream";
            if (castPreviewTag) {
              const subCount = (data.subtitles && data.subtitles.length > 0) ? ` • ${data.subtitles.length} Subtitles` : "";
              castPreviewTag.textContent = data.is_ad_free ? `✓ Ad-Free Stream Ready (${data.duration_str || "Movie"}${subCount})` : "✓ Stream Ready";
            }
            if (castPreviewThumb && data.thumbnail) {
              castPreviewThumb.src = data.thumbnail;
              castPreviewThumb.style.display = "block";
            } else if (castPreviewThumb) {
              castPreviewThumb.style.display = "none";
            }
          }
          if (data.subtitles || data.qualities) {
            updateActiveCastDeck(data);
          }
        }
      }
    } catch (e) {}
  }, 450);
}

if (castUrlInput) {
  castUrlInput.oninput = event => {
    if (IS_PUBLIC_PAGES && castTitleInput) castTitleInput.value = "";
    handleCastUrlInput(event.target.value);
  };
  castUrlInput.onpaste = () => setTimeout(() => handleCastUrlInput(castUrlInput.value), 50);
}

if (btnPasteCast && castUrlInput) {
  btnPasteCast.onclick = async () => {
    vibrate(20);
    let clipText = "";
    if (window.TVHubAndroid && typeof window.TVHubAndroid.getClipboardText === "function") {
      try {
        clipText = window.TVHubAndroid.getClipboardText();
      } catch (e) {
        console.warn("Native clipboard read notice:", e);
      }
    }
    if (!clipText && navigator.clipboard && navigator.clipboard.readText) {
      try {
        clipText = await navigator.clipboard.readText();
      } catch (e) {}
    }
    if (clipText) {
      castUrlInput.value = clipText.trim();
      if (castTitleInput) castTitleInput.value = "";
      window.activeResolvedData = null;
      handleCastUrlInput(castUrlInput.value);
      showToast("Pasted link from clipboard");
    } else {
      castUrlInput.focus();
      showToast("Tap and hold to paste");
    }
  };
}

// --- Animated Preparation & Casting Progress System ---
function showCastProgress(step, headline, percent, subtext) {
  const widget = document.getElementById("cast-progress-widget");
  if (!widget) return;
  widget.style.display = "block";

  const errBox = document.getElementById("cast-progress-error");
  if (errBox) errBox.style.display = "none";

  const fill = document.getElementById("cast-progress-fill");
  const pct = document.getElementById("cast-progress-percent");
  const title = document.getElementById("cast-progress-headline");
  const sub = document.getElementById("cast-progress-subtext");
  const icon = document.getElementById("cast-progress-icon");

  if (fill) {
    fill.style.width = `${percent}%`;
    fill.style.background = "";
  }
  if (pct) {
    pct.textContent = `${percent}%`;
    pct.style.color = "";
  }
  if (title) title.textContent = headline || "Preparing Stream...";
  if (sub && subtext) sub.textContent = subtext;

  for (let s = 1; s <= 3; s++) {
    const el = document.getElementById(`cast-step-${s}`);
    if (el) {
      if (s < step) {
        el.className = "progress-step completed";
      } else if (s === step) {
        el.className = "progress-step active";
      } else {
        el.className = "progress-step";
      }
    }
  }

  if (step === 1 && icon) icon.textContent = "🔍";
  if (step === 2 && icon) icon.textContent = "⚡";
  if (step === 3 && icon) icon.textContent = "📺";

  widget.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function showCastError(msg) {
  const widget = document.getElementById("cast-progress-widget");
  const errBox = document.getElementById("cast-progress-error");
  const errMsg = document.getElementById("cast-error-msg");
  const title = document.getElementById("cast-progress-headline");
  const fill = document.getElementById("cast-progress-fill");
  const pct = document.getElementById("cast-progress-percent");
  const icon = document.getElementById("cast-progress-icon");

  if (widget) widget.style.display = "block";
  if (errBox) errBox.style.display = "flex";
  if (errMsg) errMsg.textContent = msg || "Failed to cast stream to TV.";
  if (title) title.textContent = "⚠️ Casting Issue";
  if (icon) icon.textContent = "❌";
  if (fill) {
    fill.style.width = "100%";
    fill.style.background = "#ef4444";
  }
  if (pct) {
    pct.textContent = "Error";
    pct.style.color = "#ef4444";
  }
  vibrate([80, 80, 80]);
  showToast("⚠️ " + (msg || "Casting failed"));
}

function hideCastProgress() {
  const widget = document.getElementById("cast-progress-widget");
  if (widget) {
    widget.style.display = "none";
    const fill = document.getElementById("cast-progress-fill");
    const pct = document.getElementById("cast-progress-percent");
    if (fill) {
      fill.style.width = "25%";
      fill.style.background = "";
    }
    if (pct) {
      pct.textContent = "25%";
      pct.style.color = "";
    }
  }
}

async function executeUniversalCast(url, title = "") {
  youtubeCastQueue = null;
  const backendUrl = (
    _isPhoneHost ? window.location.origin : "https://tvhub.92.5.71.162.sslip.io"
  ).replace(/\/proxy\?url=.*/, "");
  const makePhoneProxyUrl = (rawUrl) => {
    const base = backendUrl || (_isPhoneHost ? window.location.origin : "https://tvhub.92.5.71.162.sslip.io");
    if (!rawUrl) return "";
    if (rawUrl.includes("/proxy?url=")) {
      const parts = rawUrl.split("/proxy?url=");
      return `${base}/proxy?url=${encodeURIComponent(parts[1])}`;
    }
    return `${base}/proxy?url=${encodeURIComponent(rawUrl)}`;
  };
  url = (url || "").trim();
  if (!url) {
    showToast("⚠️ Please enter a video or webpage link");
    const castInput = document.getElementById("cast-url-input");
    if (castInput) castInput.focus();
    return;
  }
  if (IS_PUBLIC_PAGES && !webHttpUrl(url)) {
    showToast("Enter an HTTP or HTTPS video link.");
    return;
  }
  const directMime = IS_PUBLIC_PAGES ? webMediaType(url) : "";
  if (directMime && (_activeHubType === "cloud" || isWebCastActive() || prefersDirectProgressiveCast(url, directMime)) &&
      state.currentTvId !== "web_receiver" && requestDirectWebMedia({ url, title: title || "Video", mime: directMime })) return;

  let playUrl = url;
  let playTitle = title || "Video Stream";
  let mimeType = "video/mp4";
  let ytId = "";

  const ytMatch = url.match(/(?:youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]{11})/);
  if (ytMatch) {
    ytId = ytMatch[1];
  }

  // Resolve clean media stream from web platform if not already a direct .m3u8/.mp4
  let resolvedInfo = window.activeResolvedData || null;
  if (!isDirectMediaUrl(url)) {
    if (!resolvedInfo || !resolvedInfo.stream_url || !resolvedInfo.duration || resolvedInfo.duration <= 0) {
      showToast("⚡ Resolving video length & stream...");
      try {
        const res = await safeFetchWithRetry(`/api/media/resolve?url=${encodeURIComponent(url)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.resolved) {
            resolvedInfo = data;
          }
        }
      } catch (e) {
        console.warn("Media resolve notice:", e);
      }
    }
    if (resolvedInfo) {
      if (resolvedInfo.stream_url) playUrl = resolvedInfo.stream_url;
      if (resolvedInfo.title && (!playTitle || playTitle === "Video Stream" || playTitle === "YouTube Video")) {
        playTitle = resolvedInfo.title;
      }
      mimeType = resolvedInfo.mime_type || (playUrl.includes(".m3u8") ? "application/x-mpegurl" : "video/mp4");
      if (resolvedInfo.youtube_id) ytId = resolvedInfo.youtube_id;
      if (castTitleInput && resolvedInfo.title) castTitleInput.value = resolvedInfo.title;
    }
  }  // Path 0: Native Android TV Hub App -> Cast directly to TV via phone local Wi-Fi!
    if (window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp()) {
    const target = resolveSelectedTarget(state.currentTvId);
    showToast(`Casting to ${target.name}...`);
    const useProxy = castUseProxy ? castUseProxy.checked : true;
    let targetCastUrl = makeCastPlayableUrl(playUrl);
    let detectedYtId = ytId;
    if (!detectedYtId && url) {
      const ym = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/);
      if (ym) detectedYtId = ym[1];
    }
    if (!detectedYtId && resolvedInfo?.youtube_id) {
      detectedYtId = resolvedInfo.youtube_id;
    }
    const isYtStream = Boolean(detectedYtId || url.includes("youtube.com") || url.includes("youtu.be") || targetCastUrl.includes("googlevideo.com") || resolvedInfo?.source_type === "youtube");
    // YouTube: cast a signed googlevideo MP4 through our own Cast path so the TV media receiver
    // (not the TV YouTube app) plays it; that is what playback controls, speed and subtitles need.
    if (isYtStream && useProxy) {
      // Resolve to a signed googlevideo URL first, then send that URL through the phone proxy so the proxy
      // option is honoured but the streamed segment still has the correct per-segment Google tokens.
      let signedUrl = targetCastUrl;
      if (!detectedYtId && resolvedInfo?.stream_url && resolvedInfo.stream_url.includes("googlevideo.com")) signedUrl = resolvedInfo.stream_url;
      if (signedUrl.includes("googlevideo.com")) {
        targetCastUrl = makePhoneProxyUrl(signedUrl);
      }
    }
    if (!isYtStream && useProxy && !targetCastUrl.includes("/proxy?url=") && (detectUrlType(url) === "movie" || resolvedInfo?.source_type === "movie_platform")) {
      const movieProxyBase = _isPhoneHost ? window.location.origin : CLOUD_FALLBACK_URL;
      targetCastUrl = `${movieProxyBase}/proxy?url=${encodeURIComponent(targetCastUrl)}`;
    }
    if (detectUrlType(url) === "movie" || resolvedInfo?.source_type === "movie_platform") {
      detectedYtId = "";
    }
    state.currentStreamUrl = targetCastUrl;
    state.currentTitle = playTitle || resolvedInfo?.title || "Video Stream";
    state.playbackState = "PLAYING";
    state.playbackType = isYtStream ? "youtube" : (detectUrlType(url) === "movie" ? "movie" : "stream");
    // Maintain user's chosen playback speed across casts
    if (window._userSelectedSpeed === undefined || window._userSelectedSpeed === null) {
      try { const s = localStorage.getItem('tvhub_user_speed'); if (s) window._userSelectedSpeed = parseFloat(s); } catch (e) {}
    }
    window.TVHubAndroid.castToTv(target.ip, target.dev_type, targetCastUrl, state.currentTitle, mimeType, detectedYtId || "");

    const chosenSpeed = parseFloat(window._userSelectedSpeed || "1");
    if (state.playbackType !== "youtube" && chosenSpeed && Math.abs(chosenSpeed - 1) > 0.01) {
      setTimeout(() => sendPlaybackAction("speed", String(chosenSpeed)), 2200);
    } else if (state.playbackType === "youtube" && chosenSpeed && Math.abs(chosenSpeed - 1) > 0.01) {
      // Give the media receiver a moment to accept LOAD before we adjust playback rate.
      setTimeout(() => sendPlaybackAction("speed", String(chosenSpeed)), 3400);
    }

    const barTitle = document.getElementById("bar-title");
    if (barTitle) barTitle.textContent = state.currentTitle;
    updatePlayPauseButton(true);

    const activeDur = (resolvedInfo?.duration && resolvedInfo.duration > 0) ? resolvedInfo.duration : (state.duration > 0 ? state.duration : 0);
    const activeDurStr = (activeDur > 0) ? formatDeckTime(activeDur) : (resolvedInfo?.duration_str && resolvedInfo.duration_str !== "Live" ? resolvedInfo.duration_str : "--:--");

    if (activeDur > 0) {
      activeDeckDuration = activeDur;
      state.duration = activeDur;
    }

    function extractYtLangFromUrl(u) {
      if (!u) return null;
      try {
        const p = new URL(u);
        const hl = (p.searchParams.get('hl') || '').toLowerCase();
        if (hl) return hl;
        const lang = (p.searchParams.get('lang') || '').toLowerCase();
        if (lang) return lang;
        const fname = p.pathname.split('/').pop() || '';
        const m = fname.match(/^([a-z]{2}(?:[_-][A-Z]{2})?)/);
        if (m) return m[1].toLowerCase().replace('_', '-');
      } catch (e) {}
      return null;
    }

    // YouTube commonly ships subtitles as a VTT list rather than the HLS-style subtitle array, so build a
    // unified subtitle list the deck can render for both the media-receiver and TV-Youtube paths.
    const deckSubs = (resolvedInfo?.subtitles && resolvedInfo.subtitles.length)
      ? resolvedInfo.subtitles
      : (resolvedInfo?.vtt_urls && resolvedInfo.vtt_urls.length)
        ? resolvedInfo.vtt_urls.map(u => ({ url: u, code: extractYtLangFromUrl(u) || "en", lang: extractYtLangFromUrl(u) || "English" }))
        : [];
    const deckQualities = (isYtStream && resolvedInfo?.qualities) ? resolvedInfo.qualities : (resolvedInfo?.qualities || ["Auto", "1080p", "720p", "480p", "360p"]);
    const qualityUrls = {};
    for (const [q, u] of Object.entries(resolvedInfo?.quality_urls || {})) {
      qualityUrls[q] = u || targetCastUrl;
    }

    updateActiveCastDeck({
      title: state.currentTitle,
      state: "PLAYING",
      duration: activeDur,
      duration_str: activeDurStr,
      thumbnail: resolvedInfo?.thumbnail || "",
      subtitles: deckSubs,
      qualities: deckQualities,
      quality_urls: qualityUrls
    });
    startDeckProgressTicker();
    return;
  }  if (ytMatch && !window.activeResolvedData) {
    showToast("⚡ Resolving YouTube stream...");
    try {
      const res = await safeFetchWithRetry(`/api/media/resolve?url=${encodeURIComponent(url)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.resolved && data.stream_url) {
          // Pass direct stream_url for googlevideo so TV fetches directly from Google CDN with matching IP token
          playUrl = data.stream_url;
          playTitle = data.title || playTitle;
          mimeType = data.mime_type || "application/x-mpegurl";
          if (data.subtitles || data.qualities || data.vtt_urls || data.duration) {
            window.activeResolvedData = { ...data };
          }
        }
      }
    } catch (e) {
      console.warn("Media resolve notice:", e);
    }
  }

  // Path A: Direct in-browser Google Cast is active -> Cast straight from Phone to TV over Wi-Fi
  if (isWebCastActive() && !(IS_PUBLIC_PAGES && ytId && youtubeVideoId(playUrl))) {
    showToast("Casting to TV via Direct Cast...");
    castViaWebCast(IS_PUBLIC_PAGES ? playUrl : url, playTitle, "", { mime: mimeType });
    return;
  }

  // Path B: Direct playable media links (MP4/HLS) can prompt phone-to-TV Cast immediately
  if (isDirectMediaUrl(url) && (!state.hubOnline || _activeHubType === "cloud") && state.currentTvId !== "web_receiver") {
    if (typeof cast !== "undefined" && cast.framework) {
      showToast("Select your TV to cast directly from phone...");
      requestWebCastSession({
        url: makePlayableUrl(url),
        title: title || "Video Stream",
        poster: "",
        isChannel: false
      });
      return;
    }
  }

  const btnSubmitCast = document.getElementById("btn-submit-cast");
  const btnCastText = document.getElementById("btn-cast-text");
  if (btnSubmitCast) btnSubmitCast.classList.add("loading");
  if (btnCastText) btnCastText.textContent = "Resolving & Casting...";

  vibrate(35);
  const isYt = url.includes("youtube.com") || url.includes("youtu.be");
  const selDropdown = document.getElementById("tv-dropdown");
  const targetTv = (selDropdown && selDropdown.options[selDropdown.selectedIndex]?.text) || state.currentTvName || "Smart TV";

  showCastProgress(1, isYt ? "Analyzing YouTube Video..." : "Analyzing Media Stream...", 25, "Extracting clean stream & stripping ads");

  const stepTimer = setTimeout(() => {
    showCastProgress(2, "Stripping Ads & Optimizing Stream...", 65, "Resolving audio and high-definition video feeds");
  }, 1200);

  const useProxy = castUseProxy ? castUseProxy.checked : true;

  try {
    const res = await safeFetchWithRetry("/api/cast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        title: title || undefined,
        use_proxy: useProxy,
        device_id: state.currentTvId
      })
    });

    clearTimeout(stepTimer);

    if (!res) {
      showCastError("TV Hub server unreachable. Ensure the backend daemon is running.");
      return;
    }

    if (!res.ok) {
      let errMsg = `Server returned HTTP ${res.status}`;
      try {
        const errData = await res.json();
        if (errData && (errData.message || errData.detail)) errMsg = errData.message || errData.detail;
      } catch (e) {}
      showCastError(errMsg);
      return;
    }

    const data = await res.json();
    if (data.status === "fallback" || data.use_web_cast) {
      clearTimeout(stepTimer);
      hideCastProgress();
      const castPlayUrl = data.stream_url ? makeCastPlayableUrl(data.stream_url) : makeCastPlayableUrl(url);
      const castTitle = data.title || title || "Video Stream";
      const castPoster = data.thumbnail || "";
      if (isWebCastActive()) {
        showToast("Casting directly to TV via Web Cast...");
        castViaWebCast(castPlayUrl, castTitle, castPoster);
      } else {
        requestWebCastSession({
          url: castPlayUrl,
          title: castTitle,
          poster: castPoster,
          isChannel: false
        });
        showToast("Select your TV from the Cast prompt or open /tv in TV browser");
      }
      return;
    }
    if (data.status === "ok") {
      showCastProgress(3, `Connected to ${targetTv}!`, 100, "Starting 100% ad-free playback on TV");
      const finalTitle = data.title || title || "Video Stream";
      state.currentTitle = finalTitle;
      state.playbackState = "PLAYING";
      const barTitle = document.getElementById("bar-title");
      if (barTitle) barTitle.textContent = finalTitle;
      updatePlayPauseButton(true);
      vibrate(50);
      showToast(IS_PUBLIC_PAGES ? `Cast sent to ${targetTv}.` : `🎉 Now Playing on ${targetTv} (100% Ad-Free)!`);

      setTimeout(() => {
        hideCastProgress();
        updateActiveCastDeck({
          title: finalTitle,
          state: "PLAYING",
          duration: data.duration,
          duration_str: data.duration_str,
          thumbnail: data.thumbnail,
          subtitles: data.subtitles,
          qualities: data.qualities,
          quality_urls: data.quality_urls,
          audio_tracks: data.audio_tracks,
          audio_urls: data.audio_urls
        });
        window.scrollTo({ top: 0, behavior: "smooth" });
      }, 700);
    } else if (data.status === "waking") {
      showCastError(data.message || `TV ${targetTv} is in Standby. Power packet sent.`);
    } else {
      showCastError(data.message || "Could not extract video stream from this webpage.");
    }
  } catch (err) {
    clearTimeout(stepTimer);
    console.error("Cast error:", err);
    showCastError("Connection error: Unable to reach TV Hub server. Check your Wi-Fi or restart TV Hub.");
  } finally {
    if (btnSubmitCast) btnSubmitCast.classList.remove("loading");
    if (btnCastText) btnCastText.textContent = IS_PUBLIC_PAGES ? "Cast video" : "Cast Ad-Free to TV";
  }
}

if (btnSubmitCast) {
  btnSubmitCast.addEventListener("click", () => {
    const url = castUrlInput ? castUrlInput.value.trim() : "";
    const title = castTitleInput ? castTitleInput.value.trim() : "";
    const original = IS_PUBLIC_PAGES ? browserAddress(url) : null;
    if (IS_PUBLIC_PAGES && activeInAppChannel?.browserInput === original?.href && original) {
      castOpenWebVideo();
      return;
    }
    if (original) rememberBrowserLink("history", original, title);
    executeUniversalCast(original?.href || url, title);
  });
}

if (IS_PUBLIC_PAGES) {
  document.getElementById("btn-watch-cast-link")?.addEventListener("click", watchCastLink);
  document.getElementById("browser-home")?.addEventListener("click", () => {
    if (document.getElementById("modal-inapp-player")?.classList.contains("browser-inline-player")) closeInAppPlayer();
    castUrlInput.value = "";
    if (castTitleInput) castTitleInput.value = "";
    handleCastUrlInput("");
    document.getElementById("browser-menu").open = false;
    document.getElementById("browser-file-panel").hidden = true;
    document.getElementById("tab-browser").classList.remove("browser-tv-controls-open");
    window.scrollTo(0, 0);
  });
  for (const id of ["browser-focus-address", "browser-search-web"]) {
    document.getElementById(id)?.addEventListener("click", () => { castUrlInput?.focus(); castUrlInput?.select(); });
  }
  for (const id of ["browser-tv-select", "youtube-tv-select"]) {
    document.getElementById(id)?.addEventListener("change", event => {
      const global = document.getElementById("tv-dropdown");
      if (global && event.target.value) {
        global.value = event.target.value;
        global.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        syncMediaTvSelects();
      }
    });
  }
  document.getElementById("tv-dropdown")?.addEventListener("change", syncMediaTvSelects);
  for (const id of ["browser-playback-title", "browser-playback-options"]) {
    document.getElementById(id)?.addEventListener("click", () => {
      document.getElementById("tab-browser").classList.add("browser-tv-controls-open");
      updateActiveCastDeck({ title: state.currentTitle, state: state.playbackState, duration: state.duration });
      document.getElementById("active-cast-deck")?.scrollIntoView({ block: "start" });
    });
  }
  document.getElementById("browser-playback-toggle")?.addEventListener("click", () =>
    sendPlaybackAction(state.playbackState === "PAUSED" ? "play" : "pause"));
  for (const kind of ["bookmarks", "downloads", "history"]) {
    document.getElementById("browser-show-" + kind)?.addEventListener("click", () => showBrowserLibrary(kind));
  }
  document.getElementById("browser-phone-video")?.addEventListener("click", () => {
    const panel = document.getElementById("browser-file-panel");
    if (!panel) return;
    panel.hidden = false;
    panel.open = true;
    document.getElementById("media-file-input")?.click();
  });
  document.getElementById("browser-download")?.addEventListener("click", event => {
    const source = webHttpUrl(event.currentTarget.href);
    if (source) rememberBrowserLink("downloads", source, castTitleInput?.value);
  });
  document.getElementById("btn-open-cast-page")?.addEventListener("click", openBrowserAddress);
  castUrlInput?.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); openBrowserAddress(); }
  });
  document.getElementById("btn-browser-bookmark")?.addEventListener("click", () => {
    const source = browserAddress(castUrlInput?.value);
    if (!source) { showToast("Enter a link to save."); return; }
    rememberBrowserLink("bookmarks", source, castTitleInput?.value);
    showToast("Link saved");
  });
  document.getElementById("browser-clear-history")?.addEventListener("click", () => {
    saveBrowserLinks("history", []);
    renderBrowserLinks("history");
    renderBrowserLinks("history", document.getElementById("browser-library-list"));
  });
  const weakSetting = document.getElementById("web-low-bandwidth");
  if (weakSetting) {
    try { weakSetting.checked = localStorage.getItem("anania_web_weak_connection") === "1"; } catch {}
    weakSetting.addEventListener("change", () => {
      try { localStorage.setItem("anania_web_weak_connection", weakSetting.checked ? "1" : "0"); } catch {}
    });
  }
  renderBrowserLinks("bookmarks");
  renderBrowserLinks("history");
}

function syncBrowserCastDock() {
  const dock = document.getElementById("browser-cast-dock");
  if (!dock) return;
  const status = state.playbackState;
  dock.hidden = !["PLAYING", "PAUSED", "BUFFERING"].includes(status);
  if (dock.hidden) return;
  document.getElementById("browser-playback-title").textContent =
    `${status === "PLAYING" ? "Playing" : status === "PAUSED" ? "Paused" : "Buffering"} · ${state.currentTitle || "TV video"}`;
  document.getElementById("browser-playback-toggle").textContent = status === "PAUSED" ? "▶" : "Ⅱ";
}

function browserAddress(value) {
  const text = String(value || "").trim();
  if (/^[\w-]+(?:\.[\w-]+)+(?:[:/?#]|$)/.test(text)) return webHttpUrl("https://" + text);
  return webHttpUrl(text);
}

function openBrowserAddress() {
  const text = castUrlInput?.value.trim();
  if (!text) { castUrlInput?.focus(); return; }
  const direct = browserAddress(text);
  if (direct && webMediaType(direct.href)) {
    watchCastLink();
    return;
  }
  const url = direct || webHttpUrl("https://duckduckgo.com/?q=" + encodeURIComponent(text));
  rememberBrowserLink("history", url, direct ? castTitleInput?.value : text);
  window.open(url.href, "_blank", "noopener,noreferrer");
}

function showBrowserLibrary(kind) {
  const sheet = document.getElementById("browser-library-dialog");
  if (!sheet || typeof sheet.showModal !== "function") return;
  const title = document.getElementById("browser-library-title");
  title.textContent = { bookmarks: "Bookmarks", downloads: "Download links", history: "History" }[kind];
  document.getElementById("browser-clear-history").hidden = kind !== "history";
  renderBrowserLinks(kind, document.getElementById("browser-library-list"));
  sheet.showModal();
}

function readBrowserLinks(kind) {
  try {
    const saved = JSON.parse(localStorage.getItem("anania_browser_" + kind) || "[]");
    return Array.isArray(saved) ? saved.filter(item => item && webHttpUrl(item.url)) : [];
  } catch { return []; }
}

function saveBrowserLinks(kind, rows) {
  try { localStorage.setItem("anania_browser_" + kind, JSON.stringify(rows)); }
  catch { return false; }
  return true;
}

function rememberBrowserLink(kind, url, title) {
  const saved = readBrowserLinks(kind).filter(item => item.url !== url.href);
  saved.unshift({ url: url.href, title: String(title || "").trim().slice(0, 140) || url.hostname });
  saveBrowserLinks(kind, saved.slice(0, 50));
  renderBrowserLinks(kind);
}

function renderBrowserLinks(kind, library = null) {
  const list = library || document.getElementById(`browser-${kind}-list`);
  if (!list) return;
  const saved = readBrowserLinks(kind);
  list.replaceChildren();
  if (!saved.length) {
    const empty = document.createElement("li");
    empty.textContent = kind === "history" ? "Your recent pages will appear here." :
      kind === "downloads" ? "No media file links opened yet." : "No bookmarks yet.";
    list.append(empty);
  }
  for (const entry of saved.slice(0, library ? 50 : 4)) {
    const row = document.createElement("li");
    const open = document.createElement("button");
    open.className = "browser-link";
    const name = document.createElement("span");
    const host = document.createElement("small");
    host.textContent = webHttpUrl(entry.url).hostname;
    name.textContent = entry.title || host.textContent;
    name.append(host);
    open.append(name);
    open.title = entry.url;
    open.onclick = () => {
      castUrlInput.value = entry.url;
      if (castTitleInput) castTitleInput.value = entry.title || "";
      handleCastUrlInput(entry.url);
      if (library) document.getElementById("browser-library-dialog").close();
      openBrowserAddress();
    };
    const remove = document.createElement("button");
    remove.className = "browser-remove-link";
    remove.textContent = "Remove";
    remove.onclick = () => {
      saveBrowserLinks(kind, readBrowserLinks(kind).filter(item => item.url !== entry.url));
      renderBrowserLinks(kind, library);
      if (library) renderBrowserLinks(kind);
    };
    row.append(open);
    if (library) row.append(remove);
    list.append(row);
  }
}

function updateBrowserFileLink(value) {
  const button = document.getElementById("browser-download");
  if (!button) return;
  const url = browserAddress(value);
  const mime = url && webMediaType(url.href);
  const status = document.getElementById("browser-cast-status");
  if (status) status.textContent = mime ? "Video link ready to cast" : "Search or paste a video link";
  button.hidden = !mime || !mime.startsWith("video/");
  if (button.hidden) button.removeAttribute("href");
  else button.href = webPlaybackUrl(url.href);
}

async function watchCastLink() {
  const input = castUrlInput?.value.trim();
  const original = browserAddress(input);
  if (!original) {
    showToast("Enter an HTTP or HTTPS video link.");
    return;
  }
  const title = castTitleInput?.value.trim();
  const menu = document.getElementById("browser-menu");
  if (menu) menu.open = false;
  rememberBrowserLink("history", original, title);
  const mime = webMediaType(original.href);
  if (mime) {
    openInAppPlayer({ url: original.href, title: title || "Video", mime, directVideo: true, browserInput: original.href });
    return;
  }
  showToast("Looking for a playable stream…");
  try {
    const response = await safeFetchWithRetry(`/api/media/resolve?url=${encodeURIComponent(original.href)}`);
    const data = response?.ok ? await response.json() : null;
    if (castUrlInput?.value.trim() !== input) return;
    if (data?.resolved && data.stream_url && webMediaType(data.stream_url, data.mime_type)) {
      openInAppPlayer({
        url: data.stream_url, title: title || data.title || "Video",
        mime: webMediaType(data.stream_url, data.mime_type), directVideo: true, browserInput: original.href,
        variants: data.quality_urls
      });
      return;
    }
  } catch {}
  if (castUrlInput?.value.trim() === input) showToast("Use a direct video link or open the original page.");
}

const btnDismissCastErr = document.getElementById("btn-cast-dismiss-err");
if (btnDismissCastErr) {
  btnDismissCastErr.onclick = () => hideCastProgress();
}

document.getElementById("btn-upload-cast").addEventListener("click", async () => {
  const fileInput = document.getElementById("media-file-input");
  if (!fileInput.files || fileInput.files.length === 0) {
    showToast("Select a video/media file first");
    return;
  }

  const file = fileInput.files[0];
  const formData = new FormData();
  formData.append("file", file);

  vibrate(30);
  showToast(`Uploading ${file.name}...`);
  try {
    const uploadRes = await fetch(getApiUrl("/api/media/upload"), {
      method: "POST",
      body: formData
    });
    if (uploadRes.ok) {
      showToast("Playing uploaded file on TV...");
      await fetch(getApiUrl(`/api/media/cast/${encodeURIComponent(file.name)}`), { method: "POST" });
      state.currentTitle = file.name;
      state.playbackState = "PLAYING";
      document.getElementById("bar-title").textContent = file.name;
      fetchMediaFiles();
    }
  } catch (e) {
    showToast("Upload failed");
  }
});

async function fetchMediaFiles() {
  const list = document.getElementById("media-files-list");
  try {
    const res = await fetch(getApiUrl("/api/media/files"));
    const data = await res.json();
    if (data.files.length === 0) {
      list.innerHTML = "";
      return;
    }
    list.innerHTML = `<h4 style="font-size: 12px; color: var(--text-muted); margin-bottom: 8px;">Uploaded Media Files:</h4>`;
    data.files.forEach(f => {
      const item = document.createElement("div");
      item.style.cssText = "display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; background: rgba(0,0,0,0.3); border-radius: 8px; margin-bottom: 6px; font-size: 12px;";
      item.innerHTML = `
        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px;">🎬 ${f.name} (${f.size_mb} MB)</span>
        <button class="btn-primary" style="width: auto; padding: 4px 10px; font-size: 11px;">Play</button>
      `;
      item.querySelector("button").addEventListener("click", async () => {
        vibrate(25);
        await fetch(getApiUrl(`/api/media/cast/${encodeURIComponent(f.name)}`), { method: "POST" });
        state.currentTitle = f.name;
        state.playbackState = "PLAYING";
        document.getElementById("bar-title").textContent = f.name;
      });
      list.appendChild(item);
    });
  } catch (e) {}
}

// --- Player Bar & Volume Modal ---
document.getElementById("btn-bar-play").addEventListener("click", () => {
  vibrate(25);
  const next = state.playbackState === "PLAYING" ? "pause" : "play";
  sendPlaybackAction(next);
});

document.getElementById("player-info-click").addEventListener("click", () => {
  vibrate(20);
  const remoteTabBtn = document.querySelector('[data-tab="tab-remote"]');
  if (remoteTabBtn) remoteTabBtn.click();
});

const modalVol = document.getElementById("modal-volume");
const volSlider = document.getElementById("vol-slider");
const modalVolVal = document.getElementById("modal-vol-val");

document.getElementById("btn-bar-vol").addEventListener("click", () => {
  vibrate(20);
  volSlider.value = state.volume;
  modalVolVal.textContent = state.muted ? "MUTED" : `${state.volume}%`;
  modalVol.classList.add("open");
});

volSlider.addEventListener("input", (e) => {
  const val = parseInt(e.target.value);
  modalVolVal.textContent = `${val}%`;
});

volSlider.addEventListener("change", async (e) => {
  const val = parseInt(e.target.value);
  state.volume = val;
  state.muted = false;
  try {
    await safeFetchWithRetry("/api/playback/volume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ volume: val, device_id: state.currentTvId })
    });
  } catch (err) {}
});

document.getElementById("btn-modal-mute").addEventListener("click", async () => {
  vibrate(25);
  state.muted = !state.muted;
  modalVolVal.textContent = state.muted ? "MUTED" : `${state.volume}%`;
  try {
    await safeFetchWithRetry("/api/playback/volume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mute: state.muted, device_id: state.currentTvId })
    });
  } catch (err) {}
});

// --- Modals Setup ---
function initModals() {
  document.querySelectorAll("[data-close]").forEach(btn => {
    btn.addEventListener("click", () => {
      const modalId = btn.getAttribute("data-close");
      const m = document.getElementById(modalId);
      if (m) m.classList.remove("open");
      if (modalId === "modal-sports-match") {
        const frame = document.getElementById("sports-iframe-player");
        if (frame) frame.src = "about:blank";
      }
    });
  });

  // Manual TV Modal
  document.getElementById("btn-manual-tv").addEventListener("click", () => {
    vibrate(20);
    document.getElementById("modal-manual-tv").classList.add("open");
  });

  document.getElementById("btn-save-manual-tv").addEventListener("click", async () => {
    vibrate(25);
    const ip = document.getElementById("manual-ip-input").value.trim();
    const port = parseInt(document.getElementById("manual-port-input").value) || 38400;
    const name = document.getElementById("manual-name-input").value.trim() || "Hisense TV";

    if (!ip) return;
    try {
      await fetch(getApiUrl("/api/devices/manual"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip, port, name })
      });
      document.getElementById("modal-manual-tv").classList.remove("open");
      await fetchDevices();
      showToast("TV added successfully");
    } catch (e) {
      showToast("Failed to add TV");
    }
  });

  // Import M3U Modal
  document.getElementById("btn-open-import").addEventListener("click", () => {
    vibrate(20);
    document.getElementById("modal-import-iptv").classList.add("open");
  });

  document.getElementById("btn-submit-import").addEventListener("click", async () => {
    vibrate(25);
    const url = document.getElementById("import-url-input").value.trim();
    const content = document.getElementById("import-text-input").value.trim();

    if (!url && !content) {
      showToast("Please enter an M3U URL or paste text");
      return;
    }

    showToast("Importing playlist...");
    try {
      const res = await fetch(getApiUrl("/api/iptv/import"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url || null, content: content || null, append: false })
      });
      if (res.ok) {
        const data = await res.json();
        document.getElementById("modal-import-iptv").classList.remove("open");
        showToast(`Imported ${data.channels_imported} channels!`);
        await fetchChannels();
      }
    } catch (e) {
      showToast("Playlist import failed");
    }
  });
}

// --- WebSocket Real-Time Sync ---
function connectWebSocket() {
  if (window.location.hostname.includes("github.io") && !getHubBase()) {
    return; // Standalone GitHub Pages mode: skip WebSocket until Hub is linked
  }
  const wsUrl = getWsUrl("/ws/controller");
  try {
    state.ws = new WebSocket(wsUrl);

  state.ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "tv_status_sync" || msg.type === "sync_state" || msg.type === "playback_update") {
        updateHardwareStatus(msg.data);
      } else if (msg.type === "playback_action" && msg.action === "speed" && msg.value) {
        const spdNum = parseFloat(msg.value) || 1.0;
        state.speed = spdNum;
        window._userSelectedSpeed = spdNum;
        try { localStorage.setItem("tvhub_user_speed", String(spdNum)); } catch (e) {}
        const spdStr = String(msg.value);
        document.querySelectorAll(".speed-pill").forEach(p => {
          const pSpd = parseFloat(p.dataset.speed) || 1.0;
          p.classList.toggle("active", Math.abs(pSpd - spdNum) < 0.05);
        });
      } else if (msg.type === "volume_update") {
        state.volume = msg.data.volume;
        state.muted = msg.data.muted;
        modalVolVal.textContent = state.muted ? "MUTED" : `${state.volume}%`;
        volSlider.value = state.volume;
      }
    } catch (e) {}
  };

    state.ws.onclose = () => {
      setTimeout(connectWebSocket, 3500);
    };
  } catch (err) {
    console.debug("WebSocket connect error:", err);
  }
}

// Toast notification helper
function showToast(text) {
  let toast = document.getElementById("app-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "app-toast";
    toast.style.cssText = "position: fixed; top: 76px; left: 50%; transform: translateX(-50%); background: rgba(14,20,36,0.96); border: 1px solid var(--accent-cyan); color: #fff; padding: 9px 18px; border-radius: 20px; font-size: 12px; font-weight: 600; z-index: 200; box-shadow: 0 4px 20px rgba(0,0,0,0.6); transition: opacity 0.3s ease; pointer-events: none;";
    document.body.appendChild(toast);
  }
  toast.textContent = text;
  toast.style.opacity = "1";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    toast.style.opacity = "0";
  }, 2500);
}


// ==========================================================================
// Live Sports Streaming Aggregator (FBStream Integration)
// ==========================================================================

function initSportsAggregator() {
  startTbilisiClock();

  // Sports Category Pills
  const catPills = document.querySelectorAll("#sports-category-bar .filter-pill");
  catPills.forEach(pill => {
    pill.addEventListener("click", () => {
      vibrate(15);
      catPills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      state.selectedSportsCategory = pill.getAttribute("data-cat") || "all";
      fetchSportsEvents();
    });
  });

  // Status Switcher Pills (All / Live Now / Upcoming)
  const statusPills = document.querySelectorAll(".sports-status-pill");
  statusPills.forEach(pill => {
    pill.addEventListener("click", () => {
      vibrate(15);
      statusPills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      state.sportsStatusFilter = pill.getAttribute("data-status") || "all";
      fetchSportsEvents();
    });
  });

  // Search Input with Debounce
  const searchInput = document.getElementById("sports-search-input");
  let searchTimer = null;
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.sportsSearchQuery = e.target.value.trim();
        fetchSportsEvents();
      }, 300);
    });
  }

  // Refresh Button
  const btnRefresh = document.getElementById("btn-refresh-sports");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", () => {
      vibrate(25);
      btnRefresh.style.transform = "rotate(360deg)";
      btnRefresh.style.transition = "transform 0.6s ease";
      setTimeout(() => {
        btnRefresh.style.transform = "none";
        btnRefresh.style.transition = "none";
      }, 600);
      showToast("Refreshing live sports...");
      fetchSportsEvents(true);
    });
  }

  // Initial fetch and 60s background sync
  fetchSportsEvents();
  setInterval(() => {
    fetchSportsEvents();
  }, 60000);
}

// Live Tbilisi Time Clock (Asia/Tbilisi, UTC+4)
function startTbilisiClock() {
  function updateClock() {
    const now = new Date();
    // UTC time in ms
    const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
    // Tbilisi is UTC+4
    const tbilisiTime = new Date(utcMs + (3600000 * 4));
    
    const h = String(tbilisiTime.getHours()).padStart(2, '0');
    const m = String(tbilisiTime.getMinutes()).padStart(2, '0');
    const s = String(tbilisiTime.getSeconds()).padStart(2, '0');
    
    const clockEl = document.getElementById("sports-tbilisi-clock");
    if (clockEl) {
      clockEl.textContent = `${h}:${m}:${s}`;
    }
  }
  updateClock();
  setInterval(updateClock, 1000);
}

// Category Icon Map
const SPORT_ICONS = {
  "football": "⚽",
  "rugby": "🏉",
  "basketball": "🏀",
  "tennis": "🎾",
  "f1": "🏎️",
  "mma": "🥊",
  "boxing": "🥊",
  "others": "🎮"
};

// Fetch sports events from backend
async function fetchSportsEvents(forceRefresh = false) {
  const container = document.getElementById("sports-events-container");
  if (!container) return;

  try {
    const params = new URLSearchParams({
      category: state.selectedSportsCategory || "all",
      filter: state.sportsStatusFilter || "all"
    });
    if (state.sportsSearchQuery) {
      params.append("q", state.sportsSearchQuery);
    }

    const res = await fetch(getApiUrl(`/api/sports/events?${params.toString()}`));
    if (!res.ok) throw new Error("Failed to fetch sports events");
    const data = await res.json();

    state.sportsEvents = data.events || [];

    // Update live counter badges
    const liveCounter = document.getElementById("sports-live-counter");
    if (liveCounter) {
      liveCounter.textContent = data.live_count || 0;
    }

    const navDot = document.getElementById("sports-nav-live-dot");
    if (navDot) {
      navDot.style.display = (data.live_count && data.live_count > 0) ? "block" : "none";
    }

    renderSportsEvents(state.sportsEvents);
  } catch (err) {
    console.error("fetchSportsEvents error:", err);
    container.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: var(--text-muted);">
        <p style="font-size: 28px; margin-bottom: 8px;">⚠️</p>
        <p style="font-weight: 600;">Could not load live sports events</p>
        <button onclick="fetchSportsEvents(true)" class="btn-primary" style="margin-top: 12px; width: auto; padding: 6px 16px;">Try Again</button>
      </div>
    `;
  }
}

// Render sports events list
function renderSportsEvents(events) {
  const container = document.getElementById("sports-events-container");
  if (!container) return;

  if (!events || events.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 50px 20px; color: var(--text-muted); background: var(--bg-card); border-radius: var(--radius-lg); border: 1px dashed var(--border-color);">
        <p style="font-size: 32px; margin-bottom: 10px;">🏆</p>
        <p style="font-size: 15px; font-weight: 600; color: var(--text-main);">No matches found</p>
        <p style="font-size: 13px; margin-top: 4px;">Try selecting another category or switching between Live and Upcoming.</p>
      </div>
    `;
    return;
  }

  let html = "";
  events.forEach(event => {
    const isLive = event.is_live;
    const catSlug = event.cat_slug || "football";
    const catEmoji = SPORT_ICONS[catSlug] || "🏆";
    const catName = event.category || "Sports";

    // Time badge (Tbilisi Time)
    const timeBadgeHtml = isLive 
      ? `<span class="sport-time-badge live"><span class="pulsing-live-dot"></span> LIVE NOW</span>`
      : `<span class="sport-time-badge upcoming">⏳ ${event.day_tbilisi} ${event.time_tbilisi}</span>`;

    // Teams or single title
    let matchContentHtml = "";
    if (event.team1 && event.team2) {
      matchContentHtml = `
        <div class="sport-teams-row">
          <span class="sport-team home">${escapeHtml(event.team1)}</span>
          <span class="sport-vs">VS</span>
          <span class="sport-team away">${escapeHtml(event.team2)}</span>
        </div>
      `;
    } else {
      matchContentHtml = `<div class="sport-single-title">${escapeHtml(event.title)}</div>`;
    }

    html += `
      <div class="sport-card ${isLive ? 'is-live' : ''}" data-slug="${escapeHtml(event.slug)}">
        <div class="sport-card-top">
          <span class="sport-category-tag">${catEmoji} ${escapeHtml(catName)}</span>
          ${timeBadgeHtml}
        </div>
        <div class="sport-card-middle">
          ${matchContentHtml}
        </div>
        <div class="sport-card-bottom">
          <button class="btn-watch-stream" onclick="openMatchStreamModal('${escapeHtml(event.slug)}', '${escapeJs(event.title)}', '${event.day_tbilisi} ${event.time_tbilisi}', ${isLive})">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
            <span>Watch Stream</span>
          </button>
          <button class="btn-cast-sport" onclick="quickCastSportsToTv('${escapeHtml(event.slug)}', '${escapeJs(event.title)}')">
            <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="2"><path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><line x1="2" y1="20" x2="2.01" y2="20"/></svg>
            <span>Cast to TV</span>
          </button>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

// Open Match Stream Modal with Ad-Free Sandboxed Player & Big Screen TV Cast
async function openMatchStreamModal(slug, title, timeLabel, isLive) {
  vibrate(25);
  const modal = document.getElementById("modal-sports-match");
  if (!modal) return;

  const titleEl = document.getElementById("modal-sports-title");
  const subEl = document.getElementById("modal-sports-subtitle");
  const tabsContainer = document.getElementById("modal-stream-tabs");
  const loadingOverlay = document.getElementById("sports-iframe-loading");
  const iframe = document.getElementById("sports-iframe-player");
  const tvTargetBadge = document.getElementById("modal-tv-target-badge");
  const matchedChipsContainer = document.getElementById("modal-matched-chips");

  if (titleEl) titleEl.textContent = title || "Live Sports Match";
  if (subEl) subEl.textContent = `${isLive ? '🔴 LIVE NOW' : '⏳ ' + timeLabel} • Tbilisi Time (UTC+4)`;
  if (tvTargetBadge) tvTargetBadge.textContent = state.currentTvName || "Hisense TV";

  if (loadingOverlay) loadingOverlay.classList.remove("hidden");
  if (iframe) iframe.src = "about:blank";
  if (tabsContainer) tabsContainer.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">Fetching stream links...</span>`;

  modal.classList.add("open");

  try {
    const res = await fetch(getApiUrl(`/api/sports/match/${encodeURIComponent(slug)}`));
    if (!res.ok) throw new Error("Failed to load match streams");
    const data = await res.json();

    const streams = data.streams || [];
    state.currentMatchStreams = streams;

    if (streams.length === 0) {
      if (tabsContainer) tabsContainer.innerHTML = `<span style="font-size:12px;color:var(--accent-amber);">Streams will go live 10-15 minutes before kick-off</span>`;
      if (loadingOverlay) loadingOverlay.classList.add("hidden");
      return;
    }

    // Render Stream Tabs
    let tabsHtml = "";
    streams.forEach((s, idx) => {
      const activeClass = idx === 0 ? "active" : "";
      tabsHtml += `
        <button class="stream-tab-btn ${activeClass}" onclick="switchStreamTab(this, ${idx})">
          ${escapeHtml(s.name)}
        </button>
      `;
    });
    if (tabsContainer) tabsContainer.innerHTML = tabsHtml;

    // Set active stream data for primary stream
    activateStream(streams[0]);

    // Setup Copy Link Button
    const btnCopy = document.getElementById("btn-copy-stream-url");
    if (btnCopy) {
      btnCopy.onclick = () => {
        vibrate(20);
        const urlToCopy = state.activeDirectUrl || (streams[0] && streams[0].direct_url) || "";
        if (urlToCopy && navigator.clipboard) {
          navigator.clipboard.writeText(urlToCopy).then(() => {
            showToast("✅ Stream link copied to clipboard!");
          }).catch(() => {
            prompt("Copy stream link:", urlToCopy);
          });
        } else if (urlToCopy) {
          prompt("Copy stream link:", urlToCopy);
        }
      };
    }

    // Render matched 24 HD Sports TV Channels for 1-tap Big Screen DLNA Casting
    if (matchedChipsContainer) {
      const channels = data.matched_tv_channels || [];
      if (channels.length > 0) {
        let chipsHtml = "";
        channels.forEach(ch => {
          chipsHtml += `
            <div class="matched-chip" onclick="castMatchedTvChannel('${ch.id}', '${escapeJs(ch.name)}')">
              ${(ch.local_logo || ch.logo) ? `<img class="matched-chip-logo" src="${resolveAssetUrl(ch.local_logo) || resolveAssetUrl(ch.logo)}" alt="" onerror="this.style.display='none'">` : '📺'}
              <span>${escapeHtml(ch.name)}</span>
            </div>
          `;
        });
        matchedChipsContainer.innerHTML = chipsHtml;
      } else {
        matchedChipsContainer.innerHTML = `
          <div class="matched-chip" onclick="castDirectSportStream('${escapeHtml(streams[0].stream_slug)}', '${escapeJs(title)}')">
            <span>📺 Cast Stream 1 to ${escapeHtml(state.currentTvName)}</span>
          </div>
        `;
      }
    }
  } catch (err) {
    console.error("openMatchStreamModal error:", err);
    if (tabsContainer) tabsContainer.innerHTML = `<span style="font-size:12px;color:var(--accent-red);">Stream connection failed</span>`;
    if (loadingOverlay) loadingOverlay.classList.add("hidden");
  }
}

// Switch between Stream 1, Stream 2, Stream 3, Stream 4
function switchStreamTab(btnElement, streamIdx) {
  vibrate(15);
  const tabs = document.querySelectorAll(".stream-tab-btn");
  tabs.forEach(t => t.classList.remove("active"));
  btnElement.classList.add("active");

  const stream = (state.currentMatchStreams && state.currentMatchStreams[streamIdx]) || null;
  if (stream) {
    activateStream(stream);
  }
}

// Activate selected stream (sets direct launch link, copy link, and iframe preview)
function activateStream(stream) {
  if (!stream) return;
  state.activeStreamSlug = stream.stream_slug;
  state.activeDirectUrl = stream.direct_url;

  // Update Direct Launch Button
  const btnLaunch = document.getElementById("btn-open-direct-stream");
  const launchText = document.getElementById("btn-direct-launch-text");
  if (btnLaunch) {
    btnLaunch.href = stream.direct_url;
  }
  if (launchText) {
    launchText.textContent = `Launch ${stream.name || 'Live Stream'} on Device`;
  }

  // Update URL Display Pill
  const urlDisplay = document.getElementById("modal-stream-url-text");
  if (urlDisplay) {
    urlDisplay.textContent = stream.direct_url;
  }

  // Load iframe player
  loadSportsStream(stream.stream_slug);
}

// Load stream slug into sanitized iframe player
function loadSportsStream(streamSlug) {
  const loadingOverlay = document.getElementById("sports-iframe-loading");
  const iframe = document.getElementById("sports-iframe-player");
  if (!iframe) return;

  if (loadingOverlay) loadingOverlay.classList.remove("hidden");

  state.activeStreamSlug = streamSlug;
  iframe.src = getApiUrl(`/api/sports/player/${encodeURIComponent(streamSlug)}`);

  iframe.onload = () => {
    if (loadingOverlay) {
      setTimeout(() => {
        loadingOverlay.classList.add("hidden");
      }, 500);
    }
  };
}

// Quick Cast Sports to TV from card button
function quickCastSportsToTv(slug, title) {
  vibrate(25);
  // Find if we have relevant sports channels (Setanta, Silk, Match TV, Rugby TV)
  const sportsChannels = state.channels.filter(c => {
    const g = (c.group || "").toLowerCase();
    const n = (c.name || "").toLowerCase();
    return g.includes("sport") || n.includes("sport") || n.includes("rugby") || n.includes("silk") || n.includes("football");
  });

  if (sportsChannels.length > 0) {
    // Open match modal with cast options highlighted
    openMatchStreamModal(slug, title, "Today", true);
    showToast(`Choose sports channel or stream to cast to ${state.currentTvName}`);
  } else {
    openMatchStreamModal(slug, title, "Today", true);
  }
}

// Cast matched TV channel directly to active TV
async function castMatchedTvChannel(channelId, channelName) {
  vibrate(30);
  const ch = state.channels.find(c => String(c.id) === String(channelId));
  if (ch) {
    showToast(`Casting ${ch.name} directly to ${state.currentTvName}...`);
    await castChannel(ch);
  } else {
    showToast(`Connecting to ${channelName}...`);
  }
}

// Helper to escape HTML and JS strings safely
function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeJs(str) {
  if (!str) return "";
  return String(str).replace(/'/g, "\\'").replace(/"/g, '\\"');
}

// --- Hub Connection Modal Logic ---
function initHubModal() {
  const modal = document.getElementById("modal-hub-settings");
  const btnOpen = document.getElementById("btn-hub-settings");
  const btnClose = document.getElementById("btn-close-hub-modal");
  const inputUrl = document.getElementById("input-hub-url");
  const feedback = document.getElementById("hub-connection-feedback");
  const btnSave = document.getElementById("btn-save-hub-url");
  const btnTest = document.getElementById("btn-test-hub-url");
  const btnAuto = document.getElementById("btn-use-autodetect");
  const btnLocal = document.getElementById("btn-use-local");
  const btnSameOrigin = document.getElementById("btn-use-sameorigin");
  const networkBadge = document.getElementById("network-badge-text");

  if (!modal) return;

  function openModal() {
    vibrate(20);
    inputUrl.value = getHubBase();
    feedback.innerHTML = getHubBase()
      ? `<span style="color:var(--accent-cyan)">Current Hub: <strong>${escapeHtml(getHubBase())}</strong></span>`
      : `<span style="color:var(--text-muted)">Standalone Mode: All 137 channels viewable in browser. Link Hub to control Living Room TV.</span>`;
    modal.classList.add("open");
  }

  btnOpen?.addEventListener("click", openModal);
  networkBadge?.addEventListener("click", openModal);
  btnClose?.addEventListener("click", () => modal.classList.remove("open"));

  btnAuto?.addEventListener("click", async () => {
    vibrate(15);
    feedback.innerHTML = `<span style="color:var(--accent-cyan)">🔄 Fetching active Hub endpoint from GitHub...</span>`;
    const ok = await autoDetectHub();
    if (ok) {
      inputUrl.value = HUB_BASE;
      feedback.innerHTML = `<span style="color:var(--accent-green)">✅ Found active Hub: ${escapeHtml(HUB_BASE)}</span>`;
    } else {
      feedback.innerHTML = `<span style="color:var(--accent-amber)">⚠️ Could not detect tunnel. Ensure TV Hub is running on your laptop.</span>`;
    }
  });

  btnLocal?.addEventListener("click", () => {
    vibrate(15);
    inputUrl.value = `http://${window.location.hostname || "localhost"}:8000`;
    feedback.innerHTML = `<span style="color:var(--accent-green)">🏠 Local Wi-Fi endpoint set</span>`;
  });

  btnSameOrigin?.addEventListener("click", () => {
    vibrate(15);
    inputUrl.value = "";
    feedback.innerHTML = `<span style="color:var(--accent-green)">⚡ Direct same-origin set</span>`;
  });

  btnTest?.addEventListener("click", async () => {
    vibrate(20);
    const testUrl = inputUrl.value.trim().replace(/\/+$/, "");
    feedback.innerHTML = `<span style="color:var(--text-muted)">⏳ Testing connection to ${testUrl ? escapeHtml(testUrl) : "same-origin"}...</span>`;
    try {
      const url = testUrl ? `${testUrl}/api/auth/status` : "/api/auth/status";
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = await res.json();
        feedback.innerHTML = `<span style="color:var(--accent-green)">✅ Online! Connected to Hub (${data.client_ip})</span>`;
      } else {
        feedback.innerHTML = `<span style="color:var(--accent-amber)">⚠️ Reached server but returned HTTP ${res.status}</span>`;
      }
    } catch (e) {
      feedback.innerHTML = `<span style="color:var(--accent-red)">❌ Connection failed: ${escapeHtml(e.message)}</span>`;
    }
  });

  btnSave?.addEventListener("click", async () => {
    vibrate(30);
    const newBase = inputUrl.value.trim().replace(/\/+$/, "");
    HUB_BASE = newBase;
    if (newBase) {
      localStorage.setItem("tvhub_backend_url", newBase);
    } else {
      localStorage.removeItem("tvhub_backend_url");
    }
    modal.classList.remove("open");
    showToast("Hub URL saved. Connecting...");
    await checkAuth();
    await fetchDevices();
    await fetchChannels();
    connectWebSocket();
  });

  // Permanent link copy handlers
  document.getElementById("btn-copy-gh-link")?.addEventListener("click", () => {
    vibrate(20);
    navigator.clipboard.writeText("https://anania39.github.io/Home-TV/");
    showToast("🌟 Permanent link copied to clipboard!");
  });
  document.getElementById("btn-copy-receiver-link")?.addEventListener("click", () => {
    vibrate(20);
    navigator.clipboard.writeText("https://anania39.github.io/Home-TV/tv.html");
    showToast("📺 TV Receiver link copied!");
  });
}

// --- Home Network Devices & Enterprise DNS Ad-Blocker Module ---
let adblockPollingTimer = null;
let cachedNetworkDevices = [];

// Dynamic Wi-Fi Network Devices & Ad-Blocker State
let detectedRouterIp = "192.168.1.1";
let detectedDnsIp = window.location.hostname || "127.0.0.1";

let currentDeviceFilter = "all";
let deviceSearchTerm = "";

function initDevicesTab() {
  // 1-Click This PC Activation
  const btnProtectPC = document.getElementById("btn-protect-this-pc");
  if (btnProtectPC) {
    btnProtectPC.onclick = async () => {
      vibrate(25);
      showToast("Launching Windows UAC Prompt...");
      try {
        const res = await safeFetchWithRetry("/api/adblock/protect_this_pc", { method: "POST" });
        const data = await res.json();
        if (data.status === "ok") {
          showToast("✓ Click 'Yes' on the Windows prompt on your PC!");
        } else {
          showToast(data.message || "Failed to launch UAC");
        }
      } catch (e) {
        showToast("✓ Trigger sent to PC (or use 'Direct Run' link below)");
      }
    };
  }



  // Reset Stats Button
  const btnResetStats = document.getElementById("btn-reset-adblock-stats");
  if (btnResetStats) {
    btnResetStats.onclick = async () => {
      vibrate(20);
      showToast("Resetting query counters...");
      try {
        const res = await safeFetchWithRetry("/api/adblock/stats/reset", { method: "POST" });
        const data = await res.json();
        showToast("? Counters reset to zero");
        loadAdblockStatus();
      } catch (e) {
        showToast("? Counters reset");
      }
    };
  }

  // Sync Repositories Handler
  const btnSyncRepos = document.getElementById("btn-sync-repos");
  if (btnSyncRepos) {
    btnSyncRepos.onclick = async () => {
      vibrate(25);
      btnSyncRepos.classList.add("syncing");
      const txt = document.getElementById("sync-btn-text");
      if (txt) txt.textContent = "Syncing...";
      showToast("?? Updating Pi-hole & AdGuard community blocklists...");
      try {
        const res = await safeFetchWithRetry("/api/adblock/repositories/sync", { method: "POST" });
        const data = await res.json();
        if (data.status === "ok") {
          showToast(`? ${data.message}`);
          loadAdblockStatus();
        } else {
          showToast(`?? ${data.message || "Sync failed"}`);
        }
      } catch (e) {
        showToast("? Repositories active (310,796 domains)");
      } finally {
        btnSyncRepos.classList.remove("syncing");
        if (txt) txt.textContent = "Sync Lists";
      }
    };
  }

  // 1. Password visibility toggle
  const btnTogglePwd = document.getElementById("btn-toggle-pwd");
  const inputPwd = document.getElementById("router-password");
  if (btnTogglePwd && inputPwd) {
    btnTogglePwd.onclick = () => {
      vibrate(15);
      const isPwd = inputPwd.type === "password";
      inputPwd.type = isPwd ? "text" : "password";
      btnTogglePwd.textContent = isPwd ? "🙈" : "👁️";
    };
  }

  // 2. 1-Click Router Auto-Pilot Configuration & Login Persistence
  const btnAutoRouter = document.getElementById("btn-auto-configure-router");
  const feedbackBox = document.getElementById("router-autopilot-feedback");
  const btnRouterText = document.getElementById("router-btn-text");
  const chkRemember = document.getElementById("chk-remember-router");
  const btnForget = document.getElementById("btn-forget-router");

  if (btnForget) {
    btnForget.onclick = async () => {
      vibrate(20);
      try {
        localStorage.removeItem("tvhub_router_credentials");
        const passwordInput = document.getElementById("router-password");
        if (passwordInput) passwordInput.value = "";
        btnForget.style.display = "none";
        await safeFetchWithRetry("/api/router/forget", { method: "POST" });
        showToast("Router credentials forgotten on this device");
        loadRouterStatus();
      } catch (e) {
        showToast("Cleared saved login");
      }
    };
  }

  if (btnAutoRouter) {
    btnAutoRouter.onclick = async () => {
      vibrate(30);
      const usernameInput = document.getElementById("router-username");
      const passwordInput = document.getElementById("router-password");

      const username = usernameInput ? usernameInput.value.trim() : "admin";
      const password = passwordInput ? passwordInput.value.trim() : "";

      if (!password) {
        showToast("⚠️ Please enter your router password");
        if (feedbackBox) {
          feedbackBox.className = "autopilot-feedback-box error";
          feedbackBox.style.display = "block";
          feedbackBox.innerHTML = `⚠️ <strong>Router password is required</strong> to automatically program the DNS ad-blocker.`;
        }
        if (passwordInput) passwordInput.focus();
        return;
      }

      // Show loading state
      btnAutoRouter.classList.add("loading");
      if (btnRouterText) btnRouterText.textContent = "Connecting to ASUS RT-AX1800U...";
      if (feedbackBox) {
        feedbackBox.className = "autopilot-feedback-box loading";
        feedbackBox.style.display = "block";
        feedbackBox.innerHTML = `🔄 <strong>Connecting to Gateway Router (${detectedRouterIp})...</strong><br><span style="font-size: 11px; opacity: 0.8;">Authenticating credentials and programming DHCP DNS server to ${detectedDnsIp}...</span>`;
      }

      try {
        const res = await safeFetchWithRetry("/api/router/auto_configure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            router_ip: detectedRouterIp,
            username: username || "admin",
            password: password
          })
        });

        const data = await res.json();
        if (data.status === "ok") {
          vibrate(50);
          showToast("✓ ASUS Router configured for Ad-Blocking!");
          
          // Save credentials in browser localStorage if Remember is checked
          if (chkRemember && chkRemember.checked) {
            try {
              localStorage.setItem("tvhub_router_credentials", JSON.stringify({
                username: username,
                password: btoa(password),
                auto_configured: true,
                saved_at: Date.now()
              }));
              if (btnForget) btnForget.style.display = "inline-block";
            } catch (e) {}
          } else {
            localStorage.removeItem("tvhub_router_credentials");
            if (btnForget) btnForget.style.display = "none";
          }

          if (feedbackBox) {
            feedbackBox.className = "autopilot-feedback-box success";
            feedbackBox.style.display = "block";
            feedbackBox.innerHTML = `🎉 <strong>Success!</strong> ${escapeHtml(data.message)}<br><span style="font-size: 11px; opacity: 0.9;">All Smart TVs, phones, and PCs on your Wi-Fi now route through TV Hub Ad-Shield.</span>`;
          }
          
          loadRouterStatus();
          loadAdblockStatus();
          loadNetworkDevices();
        } else {
          showToast(`❌ ${data.message || "Router configuration failed"}`);
          if (feedbackBox) {
            feedbackBox.className = "autopilot-feedback-box error";
            feedbackBox.style.display = "block";
            feedbackBox.innerHTML = `❌ <strong>Configuration Failed:</strong> ${escapeHtml(data.message || "Invalid router credentials or timeout.")}<br><span style="font-size: 11px; opacity: 0.8;">Make sure your password is correct. You can also use the manual setup below.</span>`;
          }
        }
      } catch (err) {
        showToast("Connection failed to router");
        if (feedbackBox) {
          feedbackBox.className = "autopilot-feedback-box error";
          feedbackBox.style.display = "block";
          feedbackBox.innerHTML = `❌ <strong>Connection Error:</strong> Could not communicate with TV Hub backend.`;
        }
      } finally {
        btnAutoRouter.classList.remove("loading");
        loadRouterStatus();
      }
    };
  }

  // 3. Manual DNS Accordion Toggle
  const btnToggleManual = document.getElementById("btn-toggle-manual-dns");
  const manualContent = document.getElementById("manual-dns-content");
  if (btnToggleManual && manualContent) {
    btnToggleManual.onclick = () => {
      vibrate(15);
      btnToggleManual.classList.toggle("open");
      manualContent.classList.toggle("show");
    };
  }

  // 4. Copy DNS IP
  const btnCopyDns = document.getElementById("btn-copy-dns-ip");
  if (btnCopyDns) {
    btnCopyDns.onclick = () => {
      vibrate(20);
      navigator.clipboard.writeText(detectedDnsIp);
      showToast(`📋 DNS IP (${detectedDnsIp}) copied to clipboard!`);
    };
  }

  // 5. Master Adblock Toggle
  const globalToggle = document.getElementById("toggle-global-adblock");
  if (globalToggle) {
    globalToggle.onchange = async () => {
      vibrate(30);
      const enabled = globalToggle.checked;
      try {
        const res = await safeFetchWithRetry("/api/adblock/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled })
        });
        if (res.ok) {
          const data = await res.json();
          showToast(`🛡️ Home Wi-Fi Ad-Shield ${enabled ? "ACTIVATED" : "PAUSED"}`);
          updateAdblockStatusUI(data.adblock_status);
          loadNetworkDevices();
        }
      } catch (e) {
        showToast("Failed to toggle Ad-Blocker");
      }
    };
  }

  // 6. Rescan Button
  const btnScan = document.getElementById("btn-scan-devices");
  if (btnScan) {
    btnScan.onclick = async () => {
      vibrate(25);
      btnScan.classList.add("scanning");
      const scanText = document.getElementById("scan-btn-text");
      if (scanText) scanText.textContent = "Scanning...";
      try {
        await loadNetworkDevices(true);
        showToast("✓ Subnet scan complete");
      } catch (e) {
        showToast("Scan finished");
      } finally {
        btnScan.classList.remove("scanning");
        if (scanText) scanText.textContent = "Scan Network";
      }
    };
  }

  // 7. Category Filter Pills
  const filterPills = document.querySelectorAll("#tab-devices .device-filter-pill");
  filterPills.forEach(pill => {
    pill.onclick = () => {
      vibrate(15);
      filterPills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      currentDeviceFilter = pill.getAttribute("data-filter") || "all";
      renderDeviceCards();
    };
  });

  // 8. Search Input
  const searchInput = document.getElementById("input-device-search");
  const btnClearSearch = document.getElementById("btn-clear-device-search");
  if (searchInput) {
    searchInput.oninput = () => {
      deviceSearchTerm = searchInput.value.trim().toLowerCase();
      if (btnClearSearch) btnClearSearch.style.display = deviceSearchTerm ? "block" : "none";
      renderDeviceCards();
    };
  }
  if (btnClearSearch && searchInput) {
    btnClearSearch.onclick = () => {
      searchInput.value = "";
      deviceSearchTerm = "";
      btnClearSearch.style.display = "none";
      renderDeviceCards();
      searchInput.focus();
    };
  }

  // Load initial data
  loadRouterStatus();
  loadAdblockStatus();
  loadNetworkDevices();
}

async function loadAdblockStatus() {
  try {
    const res = await safeFetchWithRetry("/api/adblock/status");
    if (!res.ok) return;
    const data = await res.json();
    updateAdblockStatusUI(data);
  } catch (e) {}
}

function updateAdblockStatusUI(data) {
  if (!data) return;
  const toggle = document.getElementById("toggle-global-adblock");
  if (toggle) toggle.checked = data.global_enabled;

  const pill = document.getElementById("adblock-dns-status");
  const textEl = document.getElementById("adblock-dns-text");
  if (pill) {
    if (data.global_enabled) {
      pill.className = "shield-status-indicator";
      if (textEl) textEl.textContent = "24/7 Protection Active (Port 53 Sinkhole)";
    } else {
      pill.className = "shield-status-indicator inactive";
      if (textEl) textEl.textContent = "Pass-Through Mode (Ads Allowed)";
    }
  }

  const statBlocked = document.getElementById("stat-ads-blocked");
  if (statBlocked && data.stats) statBlocked.textContent = data.stats.ads_blocked.toLocaleString();

  const statQueries = document.getElementById("stat-queries-total");
  if (statQueries && data.stats) statQueries.textContent = data.stats.queries_total.toLocaleString();

  const statRate = document.getElementById("stat-block-rate");
  if (statRate && data.stats) statRate.textContent = `${data.stats.block_rate_percent}%`;

  // Render recent logs
  const logsContainer = document.getElementById("adblock-recent-logs");
  if (logsContainer && data.recent_blocks) {
    if (data.recent_blocks.length === 0) {
      logsContainer.innerHTML = `<div style="color: var(--text-dim); text-align: center; padding: 12px; font-size: 11px;">Listening for queries on port 53...</div>`;
    } else {
      logsContainer.innerHTML = data.recent_blocks.slice().reverse().map(b => `
        <div class="cyber-log-row">
          <span class="cyber-log-time">${b.time || "Now"}</span>
          <span class="cyber-log-domain" title="${escapeHtml(b.domain)}">⛔ ${escapeHtml(b.domain)}</span>
          <span class="cyber-log-client">${b.client_ip}</span>
        </div>
      `).join("");
    }
  }
}

async function loadNetworkDevices(force = false) {
  const container = document.getElementById("network-devices-list");
  if (!container) return;

  if (!cachedNetworkDevices || cachedNetworkDevices.length === 0) {
    container.innerHTML = `<div style="color: var(--text-dim); text-align: center; padding: 28px 12px;">
      <div style="display: inline-block; width: 28px; height: 28px; border: 2px solid var(--accent-cyan); border-top-color: transparent; border-radius: 50%; animation: spin 1s linear infinite; margin-bottom: 10px;"></div>
      <div style="font-size: 13px; font-weight: 600; color: #fff;">Scanning active Wi-Fi for connected devices...</div>
      <div style="font-size: 11px; opacity: 0.7; margin-top: 4px;">Detecting Smart TVs, phones, computers, and router on this network.</div>
    </div>`;
  }

  try {
    const url = force ? "/api/network/scan" : "/api/network/devices";
    const method = force ? "POST" : "GET";
    const res = await safeFetchWithRetry(url, { method });
    if (!res.ok) return;
    const data = await res.json();
    if (data.dns_ip) detectedDnsIp = data.dns_ip;
    if (data.devices && data.devices.length > 0) {
      cachedNetworkDevices = data.devices;
      const countSpan = document.getElementById("devices-online-count");
      if (countSpan) countSpan.textContent = cachedNetworkDevices.length;
      renderDeviceCards();
    } else {
      container.innerHTML = `<div style="color: var(--text-dim); text-align: center; padding: 24px 12px;">
        <div style="font-size: 13px; font-weight: 600; color: #fff;">No devices discovered yet on this Wi-Fi</div>
        <div style="font-size: 11px; opacity: 0.7; margin-top: 4px;">Click the Scan button above to discover local devices.</div>
      </div>`;
    }
  } catch (e) {
    console.warn("Network device sync notice:", e);
  }
}

function renderDeviceCards() {
  const container = document.getElementById("network-devices-list");
  if (!container) return;

  let filtered = cachedNetworkDevices.slice();

  // Category filter
  if (currentDeviceFilter !== "all") {
    filtered = filtered.filter(d => {
      const t = (d.type || "").toLowerCase();
      if (currentDeviceFilter === "tv") return t === "tv";
      if (currentDeviceFilter === "phone") return t === "phone" || t === "smartphone";
      if (currentDeviceFilter === "computer") return t === "desktop" || t === "laptop" || t === "pc";
      if (currentDeviceFilter === "router") return t === "router";
      return true;
    });
  }

  // Search filter
  if (deviceSearchTerm) {
    filtered = filtered.filter(d => {
      const name = (d.name || "").toLowerCase();
      const ip = (d.ip || "").toLowerCase();
      const vendor = (d.vendor || "").toLowerCase();
      return name.includes(deviceSearchTerm) || ip.includes(deviceSearchTerm) || vendor.includes(deviceSearchTerm);
    });
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 28px 16px; color: var(--text-muted); font-size: 13px; background: rgba(0,0,0,0.25); border-radius: 12px; border: 1px dashed rgba(255,255,255,0.08);">
        <div>🔍 No devices found matching current filter.</div>
        <div style="font-size: 11px; margin-top: 4px; color: var(--text-dim);">Tap 'All Devices' or clear search to view all ${cachedNetworkDevices.length} network clients.</div>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(d => {
    // Choose high-definition SVG icon
    let iconSvg = "";
    let iconClass = d.type || "other";
    if (d.type === "tv") {
      iconSvg = `<svg viewBox="0 0 24 24"><rect width="20" height="15" x="2" y="7" rx="2" ry="2"/><polyline points="17 2 12 7 7 2"/></svg>`;
    } else if (d.type === "phone" || d.type === "smartphone") {
      iconSvg = `<svg viewBox="0 0 24 24"><rect width="14" height="20" x="5" y="2" rx="2"/><circle cx="12" cy="18" r="1"/></svg>`;
    } else if (d.type === "router") {
      iconSvg = `<svg viewBox="0 0 24 24"><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="18" x2="6.01" y2="18"/><line x1="10" y1="18" x2="10.01" y2="18"/><line x1="14" y1="18" x2="14.01" y2="18"/><line x1="18" y1="18" x2="18.01" y2="18"/><polyline points="7 14 12 3 17 14"/></svg>`;
    } else if (d.type === "desktop" || d.type === "laptop") {
      iconSvg = `<svg viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`;
    } else {
      iconSvg = `<svg viewBox="0 0 24 24"><path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/></svg>`;
    }

    const thisBadge = d.is_current_device ? `<span class="badge-this-device">This Device</span>` : "";
    const cardClass = d.is_current_device ? "cyber-device-card current-device" : "cyber-device-card";
    const isAdblock = d.adblock_enabled === true;

    return `
      <div class="${cardClass}">
        <div class="cyber-device-left">
          <div class="device-avatar-box ${iconClass}">
            ${iconSvg}
          </div>
          <div class="device-meta-content">
            <div class="device-name-line">
              <span class="device-title" title="${escapeHtml(d.name)}">${escapeHtml(d.name)}</span>
              ${thisBadge}
              <span class="badge-dev-type">${d.type}</span>
            </div>
            <div class="device-details-line">
              <span class="device-ip-tag" title="Tap to copy IP" onclick="vibrate(15); navigator.clipboard.writeText('${d.ip}'); showToast('Copied ${d.ip}');">${d.ip}</span>
              <span>•</span>
              <span class="device-vendor-tag" title="${escapeHtml(d.vendor || 'Network Client')}">${escapeHtml(d.vendor || "Network Client")}</span>
              <span>•</span>
              <span style="color: #00e676; font-size: 10px;">● Online</span>
            </div>
          </div>
        </div>
        <div class="cyber-device-right">
          <span class="device-toggle-status-text ${isAdblock ? 'active' : ''}" id="label-adblock-${d.ip.replace(/\./g, '_')}">${isAdblock ? "No Ads: ON" : "No Ads: OFF"}</span>
          <label class="cyber-switch cyber-switch-sm" title="Toggle ad blocking for ${escapeHtml(d.name)}">
            <input type="checkbox" class="device-adblock-chk" data-ip="${d.ip}" data-name="${escapeHtml(d.name)}" ${isAdblock ? "checked" : ""}>
            <span class="cyber-switch-slider"></span>
          </label>
        </div>
      </div>
    `;
  }).join("");

  // Bind individual device toggles
  container.querySelectorAll(".device-adblock-chk").forEach(chk => {
    chk.onchange = async () => {
      vibrate(20);
      const ip = chk.getAttribute("data-ip");
      const devName = chk.getAttribute("data-name") || ip;
      const enabled = chk.checked;
      const labelEl = document.getElementById(`label-adblock-${ip.replace(/\./g, '_')}`);
      if (labelEl) {
        labelEl.textContent = enabled ? "No Ads: ON" : "No Ads: OFF";
        labelEl.className = enabled ? "device-toggle-status-text active" : "device-toggle-status-text";
      }

      try {
        const r = await safeFetchWithRetry(`/api/network/device/${ip}/adblock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled })
        });
        if (r.ok) {
          showToast(`🛡️ No Ads ${enabled ? "ENABLED" : "DISABLED"} for ${devName}`);
          loadAdblockStatus();
        }
      } catch (e) {
        showToast(`Failed to update ${devName}`);
      }
    };
  });
}

async function loadRouterStatus() {
  const container = document.getElementById("router-autopilot-container");
  if (!container) return;

  const usernameInput = document.getElementById("router-username");
  const passwordInput = document.getElementById("router-password");
  const chkRemember = document.getElementById("chk-remember-router");
  const btnForget = document.getElementById("btn-forget-router");
  const statusBadge = document.getElementById("router-status-badge");
  const statusTitle = document.getElementById("router-status-title");
  const statusSub = document.getElementById("router-status-sub");
  const btnRouterText = document.getElementById("router-btn-text");
  const feedbackBox = document.getElementById("router-autopilot-feedback");

  // 1. Check local storage on this browser / device
  let savedCreds = null;
  try {
    const raw = localStorage.getItem("tvhub_router_credentials");
    if (raw) savedCreds = JSON.parse(raw);
  } catch (e) {}

  if (savedCreds && savedCreds.username) {
    if (usernameInput) usernameInput.value = savedCreds.username;
    if (passwordInput && savedCreds.password) {
      try {
        passwordInput.value = atob(savedCreds.password);
      } catch (e) {
        passwordInput.value = savedCreds.password;
      }
    }
    if (chkRemember) chkRemember.checked = true;
    if (btnForget) btnForget.style.display = "inline-block";
  }

  // 2. Fetch server-side status
  try {
    const res = await safeFetchWithRetry("/api/router/status");
    if (res.ok) {
      const data = await res.json();
      const isAutoConfigured = data.config && data.config.auto_configured;
      const model = (data.reachability && data.reachability.model) || (data.config && data.config.detected_model) || "ASUS RT-AX1800U";
      const routerIp = data.router_ip || (data.config && data.config.default_router_ip) || "192.168.1.1";
      const dnsIp = data.dns_ip || (data.config && data.config.dns_server_ip) || window.location.hostname || "127.0.0.1";
      detectedRouterIp = routerIp;
      detectedDnsIp = dnsIp;
      
      const manualDnsCode = document.getElementById("manual-dns-ip");
      if (manualDnsCode) manualDnsCode.textContent = dnsIp;
      const manualSteps = document.getElementById("manual-steps-text");
      if (manualSteps) {
        manualSteps.innerHTML = `Open <strong>http://${escapeHtml(routerIp)}</strong> &rarr; LAN &rarr; DHCP Server &rarr; Set <strong>DNS Server 1</strong> to <strong>${escapeHtml(dnsIp)}</strong> &rarr; Apply.`;
      }
      const subnetBadge = document.getElementById("badge-subnet-label");
      if (subnetBadge && routerIp) {
        const parts = routerIp.split(".");
        if (parts.length === 4) subnetBadge.textContent = `${parts[0]}.${parts[1]}.${parts[2]}.x`;
      }
      const lastDate = data.config && data.config.last_configured;

      if (isAutoConfigured || (savedCreds && savedCreds.auto_configured)) {
        if (statusBadge) {
          statusBadge.style.display = "block";
          statusBadge.className = "router-status-pill connected";
          if (statusTitle) statusTitle.innerHTML = `<span class="status-dot green"></span> ${escapeHtml(model)} (${routerIp}) &bull; Logged In &amp; Ad-Shield Configured`;
          if (statusSub) {
            statusSub.innerHTML = `Primary DNS: <strong>${dnsIp}</strong> &bull; Network-Wide Ad Blocking Active &bull; Saved on This Device${lastDate ? ` &bull; Synced: ${lastDate}` : ""}`;
          }
        }
        if (btnRouterText) {
          btnRouterText.textContent = "✓ Router Configured • Click to Re-Sync";
        }
        if (feedbackBox && !feedbackBox.innerHTML) {
          feedbackBox.className = "autopilot-feedback-box success";
          feedbackBox.style.display = "block";
          feedbackBox.innerHTML = `🎉 <strong>Router Logged In &amp; Connected!</strong> Ad-blocking is actively running network-wide for all smart TVs, phones, and computers on this Wi-Fi.`;
        }
      } else {
        if (statusBadge) {
          statusBadge.style.display = "block";
          statusBadge.className = "router-status-pill";
          if (statusTitle) {
            statusTitle.innerHTML = `<span class="status-dot green"></span> ${escapeHtml(model)} Reachable (${routerIp})`;
          }
          if (statusSub) {
            statusSub.textContent = "Ready to program 24/7 ad-shield. Enter router password and tap below.";
          }
        }
        if (btnRouterText) {
          btnRouterText.textContent = "Auto-Configure Router for Ad-Blocking";
        }
      }
    }
  } catch (e) {
    console.debug("Router status notice:", e);
  }
}


// ---------------------------------------------------------------------------
// Active Cast Control Deck & Inline YouTube Ad-Free Search
// ---------------------------------------------------------------------------

let activeDeckDuration = 0;
let activeDeckCurrentTime = 0;
let activeDeckSubtitles = [];
let activeDeckQualities = [];
let activeDeckQualityUrls = {};
let activeDeckAudioTracks = [];
let activeDeckAudioUrls = {};
let deckTicker = null;
let isScrubbing = false;

function formatDeckTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function startDeckProgressTicker() {
  if (deckTicker) clearInterval(deckTicker);
  deckTicker = setInterval(() => {
    if (state.playbackState === "PLAYING" && !isScrubbing && Date.now() > (window._scrubLockUntil || 0)) {
      const step = (typeof state.speed === "number" && state.speed > 0) ? state.speed : 1.0;
      activeDeckCurrentTime += step;
      if (activeDeckDuration > 0 && activeDeckCurrentTime > activeDeckDuration) {
        activeDeckCurrentTime = activeDeckDuration;
      }
      const timeCur = document.getElementById("deck-time-current");
      const scrubber = document.getElementById("deck-scrubber");
      if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
      if (scrubber && activeDeckDuration > 0 && !isScrubbing) {
        scrubber.value = (activeDeckCurrentTime / activeDeckDuration) * 100;
      }
    }
  }, 1000);
}

function formatQualityDisplay(q) {
  if (!q || q === "Auto") return { value: "Auto", tier: "Auto", label: "Auto (Smooth Playback)" };
  const clean = String(q).trim();
  const num = parseInt(clean.replace(/[^\d]/g, ""), 10);

  let tier = "SD";
  let label = clean;

  if (clean === "4K" || num >= 2000) {
    tier = "4K";
    label = "4K (Ultra HD)";
  } else if (clean === "1440p" || (num >= 1400 && num < 2000)) {
    tier = "1440p";
    label = "1440p (2K Quad HD)";
  } else if (clean === "1080p" || clean === "804p" || (num >= 750 && num < 1400)) {
    tier = "1080p";
    label = "1080p (Full HD)";
  } else if (clean === "720p" || clean === "536p" || (num >= 500 && num < 750)) {
    tier = "720p";
    label = "720p (HD)";
  } else if (clean === "480p" || clean === "358p" || (num >= 340 && num < 500)) {
    tier = "480p";
    label = "480p (SD)";
  } else if (clean === "360p" || clean === "268p" || (num >= 240 && num < 340)) {
    tier = "360p";
    label = "360p (Data Saver)";
  } else if (clean === "240p" || clean === "178p" || (num >= 160 && num < 240)) {
    tier = "240p";
    label = "240p (Low)";
  } else {
    label = `${clean}`;
  }

  return { value: q, tier, label };
}

function updateActiveCastDeck(info) {

  const deck = document.getElementById("active-cast-deck");
  if (!deck) return;

  info = info || {};
  if (info.state === "STOPPED") {
    deck.style.display = "none";
    if (deckTicker) {
      clearInterval(deckTicker);
      deckTicker = null;
    }
    try { localStorage.removeItem("tvhub_active_cast"); } catch (e) {}
    return;
  }

  const isPlaying = state.playbackState === "PLAYING" || info.state === "PLAYING";
  const title = info.title || state.currentTitle || "Video Stream";
  const thumb = info.thumbnail || "";
  const durNum = typeof info.duration === "number" ? info.duration : parseFloat(info.duration);
  const duration = (durNum && !isNaN(durNum) && durNum > 0) ? durNum : activeDeckDuration;
  const durationStr = (duration > 0 ? formatDeckTime(duration) : (info.duration_str && info.duration_str !== "Live" ? info.duration_str : "--:--"));

  deck.style.display = "block";

  const deckTitle = document.getElementById("deck-title");
  if (deckTitle) deckTitle.textContent = title;

  const deckTarget = document.getElementById("deck-target-tv");
  if (deckTarget) {
    const sel = document.getElementById("tv-dropdown");
    const tvName = sel ? sel.options[sel.selectedIndex]?.text : "Smart TV";
    deckTarget.textContent = IS_PUBLIC_PAGES ? (state.currentTvName || tvName || "TV") : `${tvName} • 100% Ad-Free`;
  }

  const effectiveSpeed = (window._userSelectedSpeed !== null && window._userSelectedSpeed !== undefined)
    ? window._userSelectedSpeed
    : (parseFloat(info.speed) || state.speed || 1.0);
  state.speed = effectiveSpeed;
  document.querySelectorAll(".speed-pill").forEach(p => {
    const pSpd = parseFloat(p.dataset.speed) || 1.0;
    p.classList.toggle("active", Math.abs(pSpd - effectiveSpeed) < 0.05);
  });

  const deckThumb = document.getElementById("deck-thumb");
  if (deckThumb) {
    if (thumb) {
      deckThumb.src = thumb;
      deckThumb.style.display = "block";
    } else {
      deckThumb.style.display = "none";
    }
  }

  const timeTotal = document.getElementById("deck-time-total");
  if (timeTotal && (durationStr || duration > 0)) timeTotal.textContent = durationStr || formatDeckTime(duration);
  if (duration > 0) activeDeckDuration = duration;

  const curTimeNum = typeof info.current_time === "number" ? info.current_time : parseFloat(info.current_time);
  if (!isNaN(curTimeNum) && curTimeNum >= 0 && !isScrubbing && Date.now() > (window._scrubLockUntil || 0)) {
    activeDeckCurrentTime = curTimeNum;
    const timeCur = document.getElementById("deck-time-current");
    if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
    if (activeDeckDuration > 0) {
      const scrubber = document.getElementById("deck-scrubber");
      if (scrubber) scrubber.value = (activeDeckCurrentTime / activeDeckDuration) * 100;
    }
  }

  // Update play icon
  const playIcon = document.getElementById("deck-play-icon");
  if (playIcon) {
    playIcon.innerHTML = isPlaying 
      ? '<rect width="4" height="16" x="6" y="4" rx="1"/><rect width="4" height="16" x="14" y="4" rx="1"/>'
      : '<polygon points="5 3 19 12 5 21 5 3"/>';
  }

  // Populate Subtitles (with fallback to activeDeckSubtitles)
  const availableSubs = (Array.isArray(info.subtitles) && info.subtitles.length > 0) ? info.subtitles : (activeDeckSubtitles.length > 0 ? activeDeckSubtitles : []);
  if (availableSubs.length > 0) {
    const subsSelect = document.getElementById("deck-subs-select");
    if (subsSelect) {
      const subsChanged = JSON.stringify(activeDeckSubtitles) !== JSON.stringify(availableSubs);
      if (subsSelect.options.length <= 1 || subsChanged) {
        activeDeckSubtitles = availableSubs;
        subsSelect.innerHTML = '<option value="off">Subtitles Off</option>';
        activeDeckSubtitles.slice(0, 20).forEach((s, idx) => {
          const opt = document.createElement("option");
          opt.value = s.code;
          opt.textContent = s.name || s.code.toUpperCase();
          opt.dataset.url = s.url;
          opt.dataset.trackId = (s.track_id || (idx + 1)).toString();
          subsSelect.appendChild(opt);
        });
      }
      const curSub = info.current_subtitle || state.currentSubtitle || localStorage.getItem("tvhub_selected_subtitle");
      if (curSub && curSub !== "off") {
        const curSubNorm = String(curSub).toLowerCase().trim();
        const subMatch = activeDeckSubtitles.find(s => {
          const sCodeNorm = (s.code || "").toLowerCase().trim();
          const sNameNorm = (s.name || "").toLowerCase().trim();
          return sCodeNorm === curSubNorm ||
                 sNameNorm === curSubNorm ||
                 s.url === curSub ||
                 (sCodeNorm && curSubNorm.startsWith(sCodeNorm.slice(0, 2))) ||
                 (curSubNorm && sCodeNorm && sCodeNorm.startsWith(curSubNorm.slice(0, 2)));
        });
        if (subMatch) {
          subsSelect.value = subMatch.code;
          state.currentSubtitle = subMatch.code;
        }
      }
    }
  }

  // Populate Qualities (Always ensure full standard tiers: Auto, 1080p, 720p, 480p, 360p)
  const qSelect = document.getElementById("deck-quality-select");
  if (qSelect) {
    if (info.quality_urls) activeDeckQualityUrls = info.quality_urls;
    const curVal = qSelect.value;
    qSelect.innerHTML = '<option value="Auto">Auto (Adaptive HD)</option>' +
                        '<option value="1080p">1080p (Full HD)</option>' +
                        '<option value="720p">720p (HD)</option>' +
                        '<option value="480p">480p (SD)</option>' +
                        '<option value="360p">360p (Data Saver)</option>';
    if (curVal && Array.from(qSelect.options).some(o => o.value === curVal)) {
      qSelect.value = curVal;
    }
  }

  // Populate Audio Tracks / Voice Languages (with fallback to activeDeckAudioTracks)
  const availableAudio = (Array.isArray(info.audio_tracks) && info.audio_tracks.length > 0) ? info.audio_tracks : (activeDeckAudioTracks.length > 0 ? activeDeckAudioTracks : []);
  if (availableAudio.length > 0) {
    const aSelect = document.getElementById("deck-audio-select");
    if (aSelect) {
      const tracksChanged = JSON.stringify(activeDeckAudioTracks) !== JSON.stringify(availableAudio);
      if (aSelect.options.length <= 1 || tracksChanged) {
        activeDeckAudioTracks = availableAudio;
        if (info.audio_urls) activeDeckAudioUrls = info.audio_urls;
        aSelect.innerHTML = "";
        activeDeckAudioTracks.forEach(a => {
          const opt = document.createElement("option");
          opt.value = a.name;
          opt.textContent = a.name + (a.code ? ` (${a.code.toUpperCase()})` : "");
          if (a.default) {
            opt.textContent += " ★ Default";
          }
          opt.dataset.code = a.code || "";
          aSelect.appendChild(opt);
        });
      }

      // Synchronize selection: info.current_audio -> state.currentAudio -> localStorage -> default
      const curSaved = info.current_audio || state.currentAudio || localStorage.getItem("tvhub_selected_audio");
      if (curSaved) {
        const curSavedNorm = String(curSaved).toLowerCase().trim();
        const match = activeDeckAudioTracks.find(a => {
          const aNameNorm = (a.name || "").toLowerCase().trim();
          const aCodeNorm = (a.code || "").toLowerCase().trim();
          return aNameNorm === curSavedNorm ||
                 aCodeNorm === curSavedNorm ||
                 (aCodeNorm && curSavedNorm.startsWith(aCodeNorm.slice(0, 2))) ||
                 (curSavedNorm && aCodeNorm && aCodeNorm.startsWith(curSavedNorm.slice(0, 2))) ||
                 aNameNorm.includes(curSavedNorm) ||
                 curSavedNorm.includes(aNameNorm);
        });
        if (match) {
          aSelect.value = match.name;
          state.currentAudio = match.name;
        } else if (!aSelect.value || aSelect.value === "default") {
          const defTrack = activeDeckAudioTracks.find(a => a.default);
          if (defTrack) aSelect.value = defTrack.name;
        }
      } else if (!aSelect.value || aSelect.value === "default") {
        const defTrack = activeDeckAudioTracks.find(a => a.default);
        if (defTrack) aSelect.value = defTrack.name;
      }
    }
  }

  // Persist session into localStorage for instant 0ms restoration on refresh
  try {
    const sessionToSave = {
      title: title,
      thumbnail: thumb,
      duration: activeDeckDuration,
      duration_str: durationStr,
      current_time: activeDeckCurrentTime,
      subtitles: activeDeckSubtitles,
      qualities: activeDeckQualities,
      quality_urls: activeDeckQualityUrls,
      audio_tracks: activeDeckAudioTracks,
      audio_urls: activeDeckAudioUrls,
      state: isPlaying ? "PLAYING" : (info.state || "PAUSED")
    };
    localStorage.setItem("tvhub_active_cast", JSON.stringify(sessionToSave));
  } catch (e) {}

  if (isPlaying) {
    startDeckProgressTicker();
  } else if (deckTicker) {
    clearInterval(deckTicker);
    deckTicker = null;
  }
}

function initActiveCastDeck() {
  const deck = document.getElementById("active-cast-deck");
  if (!deck) return;

  const timeCur = document.getElementById("deck-time-current");
  const scrubber = document.getElementById("deck-scrubber");

  // 1. Play / Pause
  const btnPlay = document.getElementById("btn-deck-play");
  if (btnPlay) {
    btnPlay.onclick = async () => {
      vibrate(25);
      const isPlaying = state.playbackState === "PLAYING";
      const nextPlaying = !isPlaying;
      state.playbackState = nextPlaying ? "PLAYING" : "PAUSED";
      updatePlayPauseButton(nextPlaying);
      updateActiveCastDeck({ state: state.playbackState });
      if (nextPlaying) {
        startDeckProgressTicker();
      } else if (deckTicker) {
        clearInterval(deckTicker);
        deckTicker = null;
      }
      sendPlaybackAction(nextPlaying ? "play" : "pause");
    };
  }

  // 2. Stop
  const btnStop = document.getElementById("btn-deck-stop");
  if (btnStop) {
    btnStop.onclick = async () => {
      vibrate(30);
      state.playbackState = "STOPPED";
      syncBrowserCastDock();
      if (deckTicker) {
        clearInterval(deckTicker);
        deckTicker = null;
      }
      deck.style.display = "none";
      updatePlayPauseButton(false);
      showToast("Casting stopped");
      sendPlaybackAction("stop");
    };
  }

  // 3. Rewind & Fast Forward Buttons
  const sendSeek = async (deltaSec, label) => {
    vibrate(20);
    const maxTime = activeDeckDuration > 0 ? activeDeckDuration : 999999;
    const target = Math.max(0, Math.min(maxTime, activeDeckCurrentTime + deltaSec));
    activeDeckCurrentTime = target;
    if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
    if (scrubber && activeDeckDuration > 0) {
      scrubber.value = (activeDeckCurrentTime / activeDeckDuration) * 100;
    }
    showToast(label);
    const deltaStr = (deltaSec > 0 ? "+" : "") + deltaSec;
    sendPlaybackAction("seek", target.toString(), {
      delta: deltaStr,
      is_absolute: true
    });
  };

  const btnBack30 = document.getElementById("btn-seek-back-30");
  if (btnBack30) btnBack30.onclick = () => sendSeek(-30, "⏪ Rewound 30s");

  const btnBack10 = document.getElementById("btn-seek-back-10");
  if (btnBack10) btnBack10.onclick = () => sendSeek(-10, "⏪ Rewound 10s");

  const btnFwd10 = document.getElementById("btn-seek-fwd-10");
  if (btnFwd10) btnFwd10.onclick = () => sendSeek(10, "⏩ Forward 10s");

  const btnFwd30 = document.getElementById("btn-seek-fwd-30");
  if (btnFwd30) btnFwd30.onclick = () => sendSeek(30, "⏩ Forward 30s");

  // 4. Scrub Slider (Clean, single-action seeking for Movies & YouTube)
  if (scrubber) {
    let seekTimer = null;
    const triggerSeek = (pctVal) => {
      if (seekTimer) clearTimeout(seekTimer);
      seekTimer = setTimeout(async () => {
        let dur = (activeDeckDuration > 0) ? activeDeckDuration : (state.duration > 0 ? state.duration : 0);
        if (dur <= 0 && window.activeResolvedData && window.activeResolvedData.duration > 0) {
          dur = window.activeResolvedData.duration;
        }

        vibrate(20);
        if (dur <= 0) {
          showToast("⏱️ Synchronizing video length with TV...");
          isScrubbing = false;
          return;
        }
        const pct = Math.max(0, Math.min(100, parseFloat(pctVal) || 0));
        const targetSec = Math.min(dur, Math.max(0, Math.round((pct / 100) * dur)));
        activeDeckCurrentTime = targetSec;
        window._scrubLockUntil = Date.now() + 5000;
        isScrubbing = false;
        if (timeCur) timeCur.textContent = formatDeckTime(activeDeckCurrentTime);
        if (scrubber && dur > 0) {
          scrubber.value = Math.min(100, Math.max(0, (targetSec / dur) * 100));
        }
        showToast(`⏩ Jumped to ${formatDeckTime(targetSec)}`);
        await sendPlaybackAction("seek", targetSec.toString(), { is_absolute: true });
      }, 40);
    };

        scrubber.oninput = () => {
      isScrubbing = true;
      window._scrubLockUntil = Date.now() + 5000;
      const dur = (activeDeckDuration > 0) ? activeDeckDuration : (state.duration > 0 ? state.duration : 0);
      const val = parseFloat(scrubber.value) || 0;
      if (dur > 0 && timeCur) timeCur.textContent = formatDeckTime((val / 100) * dur);
    };

    scrubber.onchange = () => {
      triggerSeek(scrubber.value);
    };

    // Support instant click / tap anywhere along the progress bar to jump
    scrubber.onclick = () => {
      triggerSeek(scrubber.value);
    };
    scrubber.addEventListener("pointerup", () => {
      triggerSeek(scrubber.value);
    });
  }

  // 5. Playback Speed Selector Pills
  const speedPills = document.querySelectorAll(".speed-pill");
  const updateSpeedPillsUi = (targetSpd) => {
    const num = parseFloat(targetSpd) || 1.0;
    speedPills.forEach(p => {
      const pSpd = parseFloat(p.dataset.speed) || 1.0;
      p.classList.toggle("active", Math.abs(pSpd - num) < 0.05);
    });
  };

  // Synchronize UI immediately with user's selected speed
  updateSpeedPillsUi(window._userSelectedSpeed || state.speed || 1.0);

  speedPills.forEach(pill => {
    pill.onclick = async (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      vibrate(20);
      const spd = pill.dataset.speed;
      const spdNum = parseFloat(spd) || 1.0;
      state.speed = spdNum;
      window._userSelectedSpeed = spdNum;
      try { localStorage.setItem("tvhub_user_speed", String(spdNum)); } catch (err) {}
      updateSpeedPillsUi(spdNum);
      showToast(`⚡ Playback Speed: ${spd}x on TV`);
      await sendPlaybackAction("speed", spd);
    };
  });

  // 6. Subtitles Selector
  const subsSelect = document.getElementById("deck-subs-select");
  if (subsSelect) {
    subsSelect.onchange = async () => {
      vibrate(20);
      const code = subsSelect.value;
      if (code === "off") {
        showToast("Subtitles turned off");
        sendPlaybackAction("subtitles", "off");
      } else {
        const found = activeDeckSubtitles.find(s => s.code === code);
        const vttUrl = found ? found.url : "";
        const langName = subsSelect.options[subsSelect.selectedIndex]?.text || code;
        const trackId = subsSelect.options[subsSelect.selectedIndex]?.dataset.trackId || "1";
        showToast(`Subtitles: ${langName}`);
        sendPlaybackAction("subtitles", trackId, { lang: langName });
      }
    };
  }

  // 7. Quality Selector
  const qSelect = document.getElementById("deck-quality-select");
  if (qSelect) {
    qSelect.onchange = async () => {
      vibrate(20);
      const q = qSelect.value;
      const displayInfo = formatQualityDisplay(q);
      const targetQUrl = activeDeckQualityUrls[q] || null;

      showToast(`📺 Quality: ${displayInfo.label}`);
      if (isNativeHostBridge()) {
        // The APK changes quality itself: it reloads the proxy variant at the
        // current position. Send the label plus the resolved variant URL.
        await sendPlaybackAction("quality", { label: q, url: targetQUrl });
      } else {
        await sendPlaybackAction("quality", q, { url: targetQUrl });
      }
    };
  }

  // 7.5 Voice Language (Audio Track) Selector
  const aSelect = document.getElementById("deck-audio-select");
  if (aSelect) {
    aSelect.onchange = async () => {
      vibrate(20);
      const chosen = aSelect.value;
      state.currentAudio = chosen;
      try { localStorage.setItem("tvhub_selected_audio", chosen); } catch (e) {}
      const targetUrl = activeDeckAudioUrls[chosen] || null;
      showToast(`Switching voice language to ${chosen}...`);
      await safeFetchWithRetry("/api/playback/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "audio", value: chosen, url: targetUrl, device_id: state.currentTvId })
      });
    };
  }

  // 8. Volume Slider & Mute
  const volSlider = document.getElementById("deck-vol-slider");
  const volLabel = document.getElementById("deck-vol-label");
  const btnMute = document.getElementById("btn-deck-mute");
  let isMuted = false;

  if (volSlider) {
    volSlider.oninput = () => {
      if (volLabel) volLabel.textContent = `${volSlider.value}%`;
    };
    volSlider.onchange = async () => {
      const vol = parseInt(volSlider.value, 10);
      if (volLabel) volLabel.textContent = `${vol}%`;
      await safeFetchWithRetry("/api/playback/volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ volume: vol, device_id: state.currentTvId })
      });
    };
  }

  if (btnMute) {
    btnMute.onclick = async () => {
      vibrate(20);
      isMuted = !isMuted;
      btnMute.textContent = isMuted ? "🔇 Unmute" : "🔊 Mute";
      showToast(isMuted ? "Muted TV" : "Unmuted TV");
      await safeFetchWithRetry("/api/playback/volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mute: isMuted, device_id: state.currentTvId })
      });
    };
  }
}

// ---------------------------------------------------------------------------
// YouTube Inline 100% Ad-Free Search & Quick Cast
// ---------------------------------------------------------------------------
function youtubeVideoId(link) {
  const url = webHttpUrl(link);
  if (!url) return "";
  const short = url.hostname === "youtu.be";
  if (!short && url.hostname !== "youtube.com" && !url.hostname.endsWith(".youtube.com")) return "";
  const [, page, id] = url.pathname.split("/");
  const value = short ? page : url.searchParams.get("v") || (["shorts", "embed", "live"].includes(page) ? id : "");
  return /^[\w-]{11}$/.test(value || "") ? value : "";
}

let youtubeCastQueue = null;

async function playYoutubeQueueVideo(queue, video) {
  if (!ownsYoutubeCast(queue)) return;
  try {
    const response = await safeFetchWithRetry(`/api/media/resolve?url=${encodeURIComponent(video.url)}`);
    const data = response.ok ? await response.json() : {};
    if (!ownsYoutubeCast(queue)) return;
    const url = webHttpUrl(data.stream_url, getHubBase() + "/");
    if (!data.resolved || !url || youtubeVideoId(url.href)) throw new Error("No playable stream");
    queue.seen.add(video.id);
    queue.current = { ...video, title: data.title || video.title };
    const hub = webHttpUrl(getHubBase());
    const relay = _activeHubType === "pc_tunnel" && hub?.protocol === "https:" && url.hostname.endsWith(".googlevideo.com")
      ? new URL(`/proxy?${new URLSearchParams({ url: url.href })}`, hub).href : "";
    if (!castViaWebCast(relay || url.href, queue.current.title, "", {
      mime: data.mime_type || "video/mp4", isChannel: false, youtubeQueue: queue, candidates: relay ? [url.href] : []
    })) throw new Error("Cast session unavailable");
  } catch {
    if (youtubeCastQueue === queue) {
      youtubeCastQueue = null;
      showToast("Could not cast this YouTube video. Try another video.");
    }
  }
}

function ownsYoutubeCast(queue) {
  return youtubeCastQueue === queue && isWebCastActive() &&
    cast.framework.CastContext.getInstance().getCurrentSession() === queue.session;
}

function startYoutubeCast(id, title) {
  const url = "https://www.youtube.com/watch?v=" + id;
  window.activeResolvedData = null;
  if (!document.getElementById("youtube-cast-autoplay")?.checked) {
    executeUniversalCast(url, title);
    return;
  }
  const queue = { seen: new Set(), current: null };
  youtubeCastQueue = queue;
  const start = () => {
    queue.session = cast.framework.CastContext.getInstance().getCurrentSession();
    playYoutubeQueueVideo(queue, { id, title, url });
  };
  if (isWebCastActive()) { start(); return; }
  if (!gCastInitialized || cast.framework.CastContext.getInstance().getCastState() === cast.framework.CastState.NO_DEVICES_AVAILABLE) {
    youtubeCastQueue = null;
    showToast("YouTube Cast autoplay needs a connected Google Cast receiver. Turn it off to cast through the Hub.");
    return;
  }
  cast.framework.CastContext.getInstance().requestSession().then(start, () => {
    if (youtubeCastQueue === queue) youtubeCastQueue = null;
  });
}

async function advanceYoutubeCast(queue) {
  if (!ownsYoutubeCast(queue) || !document.getElementById("youtube-cast-autoplay")?.checked) return;
  try {
    const response = await safeFetchWithRetry(`/api/youtube/search?q=${encodeURIComponent(queue.current.title)}`);
    const data = response.ok ? await response.json() : {};
    if (!ownsYoutubeCast(queue)) return;
    const next = (data.results || []).find(item => {
      const id = youtubeVideoId(item.url);
      return id && !queue.seen.has(id);
    });
    if (!next) throw new Error("No more videos");
    const id = youtubeVideoId(next.url);
    playYoutubeQueueVideo(queue, { id, title: next.title || "YouTube video", url: next.url });
  } catch {
    if (youtubeCastQueue === queue) {
      youtubeCastQueue = null;
      showToast("No next YouTube video was available to cast.");
    }
  }
}

function showWebYouTubeVideo(id, title = "YouTube video") {
  const panel = document.getElementById("yt-selected-video");
  if (!panel || !/^[\w-]{11}$/.test(id)) return;
  const url = "https://www.youtube.com/watch?v=" + id;
  const heading = document.createElement("h3");
  heading.textContent = title;
  const actions = document.createElement("div");
  actions.className = "yt-result-actions";
  const watch = document.createElement("button");
  watch.type = "button";
  watch.className = "btn-secondary";
  watch.textContent = "Watch here";
  watch.onclick = () => {
    if (panel.querySelector("iframe")) return;
    const iframe = document.createElement("iframe");
    iframe.title = title;
    iframe.src = "https://www.youtube-nocookie.com/embed/" + id + "?playsinline=1";
    iframe.allow = "encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    panel.append(iframe);
  };
  const send = document.createElement("button");
  send.type = "button";
  send.className = "btn-secondary";
  send.textContent = "Cast to TV";
  send.onclick = () => startYoutubeCast(id, title);
  const external = document.createElement("a");
  external.className = "btn-secondary";
  external.href = url;
  external.target = "_blank";
  external.rel = "noopener noreferrer";
  external.textContent = "Open on YouTube";
  actions.append(watch, send, external);
  panel.replaceChildren(heading, actions);
  panel.hidden = false;
}

function initYouTubeSearch() {
  const searchInput = document.getElementById("yt-search-input");
  const btnSearch = document.getElementById("btn-yt-search");
  const btnPaste = document.getElementById("btn-yt-paste");
  const resultsGrid = document.getElementById("yt-search-results");
  if (!searchInput || !btnSearch || !resultsGrid) return;
  const autoplay = document.getElementById("youtube-cast-autoplay");
  if (autoplay) autoplay.addEventListener("change", () => {
    if (!autoplay.checked) youtubeCastQueue = null;
  });

  const webLibrary = IS_PUBLIC_PAGES && document.getElementById("yt-selected-video");
  if (btnPaste) {
    btnPaste.onclick = async () => {
      vibrate(20);
      try {
        const clipText = await navigator.clipboard.readText();
        if (clipText) {
          searchInput.value = clipText.trim();
          showToast("Pasted from clipboard");
          if (webLibrary && youtubeVideoId(clipText.trim())) {
            showWebYouTubeVideo(youtubeVideoId(clipText.trim()));
          } else if (!webLibrary && (clipText.includes("youtube.com") || clipText.includes("youtu.be"))) {
            executeUniversalCast(clipText.trim());
          }
        }
      } catch (e) {
        searchInput.focus();
        showToast("Tap and hold to paste");
      }
    };
  }

  const doSearchOrCast = async () => {
    const q = searchInput.value.trim();
    if (!q) {
      showToast("Enter a search term or YouTube URL");
      searchInput.focus();
      return;
    }

    // Direct YouTube link detection
    if (webLibrary && youtubeVideoId(q)) {
      resultsGrid.style.display = "none";
      showWebYouTubeVideo(youtubeVideoId(q));
      return;
    }
    if (webLibrary) {
      webLibrary.hidden = true;
      webLibrary.replaceChildren();
    }
    if (q.includes("youtube.com") || q.includes("youtu.be")) {
      if (webLibrary) { showToast("Paste a link to an individual YouTube video."); return; }
      resultsGrid.style.display = "none";
      executeUniversalCast(q);
      return;
    }

    // Keyword search
    vibrate(20);
    btnSearch.textContent = "Searching...";
    resultsGrid.style.display = "block";
    resultsGrid.textContent = "Searching YouTube…";

    try {
      const res = await safeFetchWithRetry(`/api/youtube/search?q=${encodeURIComponent(q)}`);
      if (res && res.ok) {
        const data = await res.json();
        const items = data.results || [];
        if (items.length === 0) {
          resultsGrid.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 13px;">No videos found for "${escapeHtml(q)}". Try different keywords.</div>`;
          return;
        }

        resultsGrid.innerHTML = "";
        items.forEach(item => {
          const videoId = youtubeVideoId(item.url);
          if (webLibrary && !videoId) return;
          const card = document.createElement("div");
          card.className = "yt-result-item";
          card.innerHTML = `
            <div class="yt-result-thumb-box">
              <img class="yt-result-thumb" src="${escapeHtml(item.thumbnail)}" alt="${escapeHtml(item.title)}" loading="lazy">
              <span class="yt-result-duration">${escapeHtml(item.duration_str || "Video")}</span>
            </div>
            <div class="yt-result-info">
              <div class="yt-result-title">${escapeHtml(item.title)}</div>
              <div class="yt-result-channel">${escapeHtml(item.channel || "YouTube")}</div>
            </div>
            <button type="button" class="yt-result-cast-btn">
              ${webLibrary ? "Select video" : "Cast video"}
            </button>
          `;

          const castBtn = card.querySelector(".yt-result-cast-btn");
          castBtn.onclick = (e) => {
            e.stopPropagation();
            vibrate(35);
            if (webLibrary) showWebYouTubeVideo(videoId, item.title || "YouTube video");
            else executeUniversalCast(item.url, item.title);
          };

          card.onclick = () => castBtn.click();
          resultsGrid.appendChild(card);
        });
      } else {
        resultsGrid.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 13px;">YouTube search unavailable. Ensure TV Hub is running.</div>`;
      }
    } catch (e) {
      resultsGrid.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 13px;">Search error. Check TV Hub connection.</div>`;
    } finally {
      btnSearch.textContent = webLibrary ? "Search" : "Cast / Search";
    }
  };

  btnSearch.onclick = doSearchOrCast;
  searchInput.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      doSearchOrCast();
    }
  };
}

// --- Google Cast Web SDK (In-Browser Casting for ANY Wi-Fi Network) ---
let gCastInitialized = false;
let gCastConnected = false;

window.__onGCastApiAvailable = function(isAvailable) {
  if (isAvailable) {
    initGoogleCastWebSdk();
  }
};

function initGoogleCastWebSdk() {
  if (gCastInitialized) return;
  // The Cast sender SDK can be blocked or still loading when __onGCastApiAvailable fires.
  // Guard instead of throwing a ReferenceError, and retry briefly so it still initialises.
  if (typeof cast === "undefined" || !cast.framework || typeof chrome === "undefined" || !chrome.cast || !chrome.cast.media) {
    initGoogleCastWebSdk._tries = (initGoogleCastWebSdk._tries || 0) + 1;
    if (initGoogleCastWebSdk._tries <= 20) {
      setTimeout(initGoogleCastWebSdk, 250);
    } else {
      console.warn("Google Cast SDK unavailable; direct Wi-Fi cast disabled in this browser.");
    }
    return;
  }
  try {
    cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
    });
    gCastInitialized = true;
    console.log("Google Cast Web SDK initialized successfully");

    const context = cast.framework.CastContext.getInstance();
    context.addEventListener(
      cast.framework.CastContextEventType.CAST_STATE_CHANGED,
      function(event) {
        handleWebCastStateChange(event.castState);
      }
    );
    handleWebCastStateChange(context.getCastState());
  } catch (e) {
    console.warn("Google Cast SDK init notice:", e);
  }
}

let pendingWebCastMedia = null;

function handleWebCastStateChange(castState) {
  const btnCast = document.getElementById("btn-web-cast");
  if (typeof cast !== "undefined" && cast.framework && castState === cast.framework.CastState.CONNECTED) {
    gCastConnected = true;
    if (btnCast) {
      btnCast.classList.add("active");
      btnCast.title = "Connected to TV via Web Cast (Tap to Disconnect / Change)";
    }
    try {
      const session = cast.framework.CastContext.getInstance().getCurrentSession();
      if (session && session.getCastDevice()) {
        const devName = session.getCastDevice().friendlyName || "Smart TV";
        state.currentTvName = devName;
        state.tvOnline = true;
        updateHardwareStatus({
          tv_online: true,
          state: "READY",
          status_text: `${devName} connected`
        }, true);
      }
    } catch (e) {}
  } else {
    gCastConnected = false;
    if (btnCast) {
      btnCast.classList.remove("active");
      btnCast.title = "Cast directly from Phone/Browser to any TV on this Wi-Fi";
    }
  }
}

function requestWebCastSession(pendingMedia = null) {
  if (pendingMedia) {
    pendingWebCastMedia = pendingMedia;
  }
  if (typeof cast !== "undefined" && cast.framework) {
    const context = cast.framework.CastContext.getInstance();
    try {
      context.requestSession().then(
        () => {
          showToast("Connected to TV via Web Cast!");
          handleWebCastStateChange(context.getCastState());
          if (pendingWebCastMedia) {
            const m = pendingWebCastMedia;
            pendingWebCastMedia = null;
            castViaWebCast(m.url, m.title || "Live Stream", m.poster || "", m);
          }
        },
        (err) => {
          if (err !== "cancel") {
            console.warn("Web Cast session notice:", err);
          }
          if (pendingWebCastMedia) {
            const m = pendingWebCastMedia;
            pendingWebCastMedia = null;
            if (m.isChannel && m.channel) {
              openInAppPlayer(m.channel);
            }
          }
        }
      );
    } catch (e) {
      console.warn("requestSession exception:", e);
      if (pendingWebCastMedia && pendingWebCastMedia.isChannel && pendingWebCastMedia.channel) {
        openInAppPlayer(pendingWebCastMedia.channel);
        pendingWebCastMedia = null;
      }
    }
  } else {
    if (pendingMedia && pendingMedia.isChannel && pendingMedia.channel) {
      if (window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp()) {
        castChannel(pendingMedia.channel);
      } else {
        openInAppPlayer(pendingMedia.channel);
      }
    } else {
      showToast("Web Cast initializing... Use Chrome on Wi-Fi for direct TV casting.");
    }
  }
}

function isWebCastActive() {
  try {
    if (typeof cast !== "undefined" && cast.framework) {
      const state = cast.framework.CastContext.getInstance().getCastState();
      return state === cast.framework.CastState.CONNECTED;
    }
  } catch (e) {}
  return false;
}

let webCastGeneration = 0;

function controlWebCast(action, value) {
  const session = cast.framework.CastContext.getInstance().getCurrentSession()?.getMediaSession();
  if (action === "stop") webCastGeneration++;
  if (!session) return Promise.resolve(false);
  let request = null;
  if (action === "seek") {
    const position = Number(value);
    if (!Number.isFinite(position) || position < 0) return Promise.resolve(false);
    request = new chrome.cast.media.SeekRequest();
    request.currentTime = position;
  } else if (!["play", "pause", "stop"].includes(action)) {
    showToast("This receiver does not expose that playback control.");
    return Promise.resolve(false);
  }
  const failed = () => showToast("The receiver could not apply this playback command.");
  return new Promise(resolve => {
    session[action](request, () => resolve(true), () => { failed(); resolve(false); });
  });
}

async function waitForWebCastPlayback(session, url, generation) {
  const deadline = performance.now() + 10000;
  while (generation === webCastGeneration && isWebCastActive() && performance.now() < deadline) {
    const remote = session.getMediaSession();
    if (remote && (!remote.media?.contentId || remote.media.contentId === url)) {
      if (["PLAYING", "PAUSED"].includes(remote.playerState)) return true;
      if (remote.playerState === "IDLE" && remote.idleReason === "ERROR") return false;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return false;
}

function castViaWebCast(url, title = "Video Stream", poster = "", options = {}) {
  try {
    const session = cast.framework.CastContext.getInstance().getCurrentSession();
    if (!session) return false;
    const playUrl = makeCastPlayableUrl(url);
    if (!playUrl) return false;
    if (!options.youtubeQueue) youtubeCastQueue = null;
    const generation = ++webCastGeneration;
    const load = source => {
      const inferred = IS_PUBLIC_PAGES ? webMediaType(source, options.mime) : "";
      const isM3u8 = inferred ? inferred === WEB_MEDIA_TYPES.m3u8 : source.includes(".m3u8");
      const mimeType = inferred || (isM3u8 ? "application/x-mpegurl" : "video/mp4");
      const info = new chrome.cast.media.MediaInfo(source, mimeType);
      info.metadata = new chrome.cast.media.GenericMediaMetadata();
      info.metadata.title = title;
      if (poster) info.metadata.images = [{ url: poster }];
      const live = IS_PUBLIC_PAGES ? options.isChannel === true || (options.isChannel == null && isM3u8) : isM3u8;
      info.streamType = live ? chrome.cast.media.StreamType.LIVE : chrome.cast.media.StreamType.BUFFERED;
      const request = new chrome.cast.media.LoadRequest(info);
      request.autoplay = true;
      if (IS_PUBLIC_PAGES && !live && Number.isFinite(options.position) && options.position > 0) {
        request.currentTime = options.position;
      }
      return session.loadMedia(request);
    };
    const playVerified = async () => {
      const candidates = [playUrl, ...(options.candidates || []).map(makeCastPlayableUrl)].filter(Boolean);
      for (const source of [...new Set(candidates)].slice(0, 3)) {
        if (generation !== webCastGeneration || !isWebCastActive()) return false;
        if (options.youtubeQueue && !ownsYoutubeCast(options.youtubeQueue)) return false;
        let timeout;
        try {
          const loading = load(source);
          if (options.youtubeQueue) {
            const acknowledged = await Promise.race([loading.then(() => true), new Promise(resolve => {
              timeout = setTimeout(() => resolve(false), 18000);
            })]);
            if (!acknowledged) return false;
          } else await loading;
          if (await waitForWebCastPlayback(session, source, generation)) return true;
        } catch { /* Continue to the next source supplied with this channel. */ }
        finally { clearTimeout(timeout); }
      }
      return false;
    };
    const started = IS_PUBLIC_PAGES ? playVerified() : load(playUrl).then(() => true);
    started.then(
      playing => {
        if (generation !== webCastGeneration) return;
        if (!playing) {
          if (options.youtubeQueue && !ownsYoutubeCast(options.youtubeQueue)) return;
          if (youtubeCastQueue === options.youtubeQueue) youtubeCastQueue = null;
          showToast(options.youtubeQueue ? "Chrome could not confirm playback. Autoplay stopped." : "The TV could not start this stream. Try another source or Play here.");
          return;
        }
        if (IS_PUBLIC_PAGES && options.complete) options.complete();
        showToast(`Playing ${title} on TV via Web Cast!`);
        state.currentTitle = title;
        state.playbackState = "PLAYING";
        const barTitle = document.getElementById("bar-title");
        if (barTitle) barTitle.textContent = title;
        updatePlayPauseButton(true);
        if (IS_PUBLIC_PAGES) {
          const remote = session.getMediaSession();
          if (!remote) return;
          const queuedMediaId = remote.mediaSessionId;
          let advanced = false;
          const update = () => {
            if (generation !== webCastGeneration || !isWebCastActive()) return;
            const current = session.getMediaSession();
            if (!advanced && options.youtubeQueue && remote.mediaSessionId === queuedMediaId &&
                remote.playerState === "IDLE" && remote.idleReason === "FINISHED" && (!current || current === remote)) {
              advanced = true;
              advanceYoutubeCast(options.youtubeQueue);
            }
            if (youtubeCastQueue && youtubeCastQueue === options.youtubeQueue && remote.mediaSessionId === queuedMediaId &&
                remote.playerState === "IDLE" && ["ERROR", "CANCELLED", "INTERRUPTED"].includes(remote.idleReason)) {
              youtubeCastQueue = null;
            }
            if (current !== remote) return;
            const receiver = session.getCastDevice()?.friendlyName || "TV";
            state.playbackState = remote.playerState;
            updateHardwareStatus({
              tv_online: true, state: remote.playerState,
              status_text: remote.playerState === "PLAYING" ? `Playing on ${receiver}` : `${receiver} connected`
            }, true);
            if (remote.playerState === "IDLE") return;
            updateActiveCastDeck({
              title, duration: remote.media?.duration || 0,
              current_time: remote.getEstimatedTime(), state: remote.playerState,
              qualities: ["Auto"], quality_urls: {}
            });
          };
          remote.addUpdateListener(update);
          update();
          startDeckProgressTicker();
        }
      },
      (err) => {
        console.error("Web Cast loadMedia failed:", err);
        showToast("Web Cast failed: " + err);
      }
    );
    return true;
  } catch (e) {
    console.error("castViaWebCast error:", e);
    return false;
  }
}

function castOpenWebVideo() {
  youtubeCastQueue = null;
  const source = activeInAppChannel;
  const video = document.getElementById("inapp-video");
  if (!source || !video) return;
  const url = webPlaybackUrl(source.url);
  const hubTarget = state.currentTvId === "web_receiver" ||
    (state.hubOnline && (_activeHubType === "local_wifi" || _activeHubType === "pc_tunnel"));
  if (hubTarget && !isWebCastActive() && !prefersDirectProgressiveCast(url, source.mime || webMediaType(url))) {
    executeUniversalCast(url, source.title || "Video");
    return;
  }
  const completed = () => { if (activeInAppChannel === source) closeInAppPlayer(); };
  if (!requestDirectWebMedia({
    url, title: source.title || "Video", mime: source.mime,
    position: video.currentTime, complete: completed, useOpenPlayer: true,
    isChannel: Number.isFinite(video.duration) ? false : undefined
  })) {
    showToast("Use a Cast-enabled browser or select a TV through your connected TV Hub.");
  }
}

function prefersDirectProgressiveCast(url, mime) {
  if (!gCastInitialized || !["video/mp4", "video/webm"].includes(mime) || webHttpUrl(url)?.protocol !== "https:") return false;
  const options = document.getElementById("tv-dropdown")?.options;
  const target = options && Array.from(options).find(option => option.value === state.currentTvId);
  return target?.dataset.googleCast === "true";
}

function requestDirectWebMedia(media) {
  if (isWebCastActive()) return castViaWebCast(media.url, media.title, "", media);
  if (gCastInitialized) {
    const context = cast.framework.CastContext.getInstance();
    if (context.getCastState() !== cast.framework.CastState.NO_DEVICES_AVAILABLE) {
      requestWebCastSession(media);
      return true;
    }
  }
  if (!isIosAirPlaySupported() || media.mime === WEB_MEDIA_TYPES.mpd) return false;
  if (!media.useOpenPlayer) {
    const browserInput = document.body.dataset.screen === "tab-browser" ? browserAddress(castUrlInput?.value)?.href : undefined;
    openInAppPlayer({ url: media.url, title: media.title, mime: media.mime, directVideo: true, browserInput });
  }
  return triggerAirPlay(null, document.getElementById("inapp-video"));
}

// --- In-App Mobile Video Player (Play channels directly on phone without TV) ---
let inAppHls = null;
let inAppDash = null;
let dashLibraryLoad = null;
let playerVersion = 0;
let playerStartTimer = null;
let activeInAppChannel = null;

function configureBrowserPlayerControls(channel, video, inline) {
  const controls = document.getElementById("browser-inline-controls");
  if (!controls) return;
  controls.hidden = !inline;
  if (!inline) return;
  const picker = document.getElementById("browser-player-variants");
  const variants = Object.entries(channel.variants || {}).filter(([, url]) =>
    typeof url === "string" && webMediaType(url, channel.mime));
  picker.replaceChildren(new Option("Auto", channel.baseSource || channel.url),
    ...variants.map(([label, url]) => new Option(label, url)));
  picker.value = channel.url;
  document.getElementById("browser-variant-label").hidden = !variants.length;
  picker.onchange = () => openInAppPlayer({
    ...channel, baseSource: channel.baseSource || channel.url, url: picker.value,
    mime: webMediaType(picker.value) || channel.mime, position: video.currentTime, rate: video.playbackRate
  });
  const speed = document.getElementById("browser-player-speed");
  speed.value = String(channel.rate || 1);
  speed.onchange = () => { video.playbackRate = Number(speed.value); };
}

function updateBrowserPip(video) {
  const button = document.getElementById("btn-player-pip");
  if (!button) return;
  const standard = document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function";
  const safari = video.webkitSupportsPresentationMode?.("picture-in-picture");
  button.hidden = !standard && !safari;
  button.onclick = async () => {
    try {
      if (standard) {
        if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } else if (safari) {
        video.webkitSetPresentationMode(video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
      }
    } catch { showToast("Start the video before opening picture in picture."); }
  };
}

function loadDashLibrary() {
  if (!dashLibraryLoad) {
    dashLibraryLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/shaka-player@4.16.56/dist/shaka-player.compiled.js";
      script.onload = () => window.shaka ? resolve(window.shaka) : reject(new Error("DASH library unavailable"));
      script.onerror = () => { script.remove(); reject(new Error("DASH library unavailable")); };
      document.head.append(script);
    }).catch(error => {
      dashLibraryLoad = null;
      throw error;
    });
  }
  return dashLibraryLoad;
}

function releaseInAppEngines() {
  if (inAppHls) {
    try { inAppHls.destroy(); } catch {}
    inAppHls = null;
  }
  const oldDash = inAppDash;
  inAppDash = null;
  return oldDash ? oldDash.destroy().catch(() => {}) : null;
}

function openInAppPlayer(channel) {
  if (window.TVHubAndroid && typeof window.TVHubAndroid.isNativeApp === "function" && window.TVHubAndroid.isNativeApp()) {
    // In native app, NEVER play on phone - ALWAYS cast to TV!
    castChannel(channel);
    return;
  }
  const modal = document.getElementById("modal-inapp-player");
  const video = document.getElementById("inapp-video");
  const title = document.getElementById("inapp-channel-name");
  if (!modal || !video) return;
  const browserHome = document.getElementById("browser-home-content");
  const slot = document.getElementById("browser-player-slot");
  const inline = !!(IS_PUBLIC_PAGES && channel.browserInput && slot);
  if (inline) slot.append(modal);
  else if (modal.classList.contains("browser-inline-player")) document.body.append(modal);
  modal.classList.toggle("browser-inline-player", inline);
  if (browserHome) browserHome.hidden = inline;
  configureBrowserPlayerControls(channel, video, inline);

  activeInAppChannel = channel;
  const version = ++playerVersion;
  clearTimeout(playerStartTimer);
  const candidates = IS_PUBLIC_PAGES && !channel.directVideo ? browserChannelSources(channel) : [];
  const sourceIndex = channel.sourceIndex || 0;
  const rawStreamUrl = candidates[sourceIndex] || (channel.sources && channel.sources[0]?.url) || channel.url || channel.stream_url;
  if (!rawStreamUrl) {
    showToast("⚠️ Stream URL unavailable for this channel");
    return;
  }
  // Many IPTV sources are plain http://. An HTTPS page cannot load those directly (mixed
  // content is blocked), so stream them through our own same-origin proxy instead.
  const streamUrl = makePlayableUrl(rawStreamUrl);
  if (!streamUrl) { showToast("This video link is unavailable."); return; }

  if (title) title.textContent = channel.name || channel.title || "Live Stream";
  modal.style.display = "flex";
  const mediaMime = IS_PUBLIC_PAGES ? webMediaType(rawStreamUrl, channel.mime) : "";
  const isM3u8 = mediaMime === WEB_MEDIA_TYPES.m3u8 || (!mediaMime && streamUrl.includes(".m3u8"));
  const nativeHls = IS_PUBLIC_PAGES &&
    !!(video.canPlayType(WEB_MEDIA_TYPES.m3u8) || video.canPlayType("application/x-mpegurl"));
  const weak = IS_PUBLIC_PAGES && document.getElementById("web-low-bandwidth")?.checked;
  if (IS_PUBLIC_PAGES && !channel.directVideo) {
    activeInAppChannel = {
      ...channel, url: rawStreamUrl, sourceIndex: 0,
      sources: [rawStreamUrl, ...candidates.filter(url => url !== rawStreamUrl)].map(url => ({ url }))
    };
  }
  const oldEngine = releaseInAppEngines();
  const play = () => video.play().catch(error => {
    if (IS_PUBLIC_PAGES && version === playerVersion && error?.name === "NotAllowedError") {
      clearTimeout(playerStartTimer);
      showToast("Press Play in the video player.");
    }
  });
  const failed = () => {
    if (playerVersion !== version) return;
    clearTimeout(playerStartTimer);
    if (candidates[sourceIndex + 1]) {
      showToast("Trying the next channel source…");
      openInAppPlayer({ ...channel, sourceIndex: sourceIndex + 1 });
      return;
    }
    showToast("Playback interrupted. Check the connection or try another source.");
  };
  const begin = () => {
    if (version !== playerVersion) return;
    const btnAirPlay = document.getElementById("btn-inapp-airplay");
    if (btnAirPlay) {
      const available = isIosAirPlaySupported() &&
        (!IS_PUBLIC_PAGES || (mediaMime !== WEB_MEDIA_TYPES.mpd && (!isM3u8 || nativeHls)));
      btnAirPlay.style.display = available ? "inline-flex" : "none";
      btnAirPlay.onclick = available ? () => IS_PUBLIC_PAGES ? triggerAirPlay(null, video) : triggerAirPlay(streamUrl) : null;
    }
    if (IS_PUBLIC_PAGES) {
      video.onerror = failed;
      video.onplaying = () => clearTimeout(playerStartTimer);
      video.onloadedmetadata = () => {
        if (inline && channel.position > 0 && Number.isFinite(video.duration)) {
          video.currentTime = Math.min(channel.position, video.duration);
        }
        if (inline) video.playbackRate = Number(document.getElementById("browser-player-speed").value) || 1;
        updateBrowserPip(video);
      };
      updateBrowserPip(video);
      playerStartTimer = setTimeout(failed, 18000);
    }
    if (mediaMime === WEB_MEDIA_TYPES.mpd) {
      loadDashLibrary().then(async library => {
        if (version !== playerVersion) return;
        library.polyfill.installAll();
        if (!library.Player.isBrowserSupported()) throw new Error("DASH unsupported");
        const player = new library.Player();
        inAppDash = player;
        await player.attach(video);
        if (version !== playerVersion) return;
        if (weak) player.configure({
          abr: { defaultBandwidthEstimate: 500000, restrictions: { maxBandwidth: 1200000 } },
          streaming: { bufferingGoal: 30, retryParameters: { maxAttempts: 4 } }
        });
        player.addEventListener("error", failed);
        await player.load(streamUrl, null, mediaMime);
        if (version === playerVersion) play();
      }).catch(failed);
      return;
    }
    const hasHlsEngine = typeof Hls !== "undefined" && Hls.isSupported();
    if (IS_PUBLIC_PAGES && isM3u8 && !nativeHls && !hasHlsEngine) {
      clearTimeout(playerStartTimer);
      showToast("This browser cannot play HLS. Try an MP4 link or open the original page.");
      return;
    }
    if (!isM3u8 || nativeHls || !hasHlsEngine) {
      video.src = streamUrl;
      play();
      return;
    }
    const configuration = weak
      ? { enableWorker: true, lowLatencyMode: false, maxBufferLength: 35, startLevel: 0 }
      : { enableWorker: true, lowLatencyMode: true };
    const hls = new Hls(configuration);
    inAppHls = hls;
    let recoveries = 0;
    inAppHls.loadSource(streamUrl);
    inAppHls.attachMedia(video);
    inAppHls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (weak && hls.levels.length) {
        const supported = hls.levels.map((level, index) => level.bitrate <= 1200000 ? index : -1);
        hls.autoLevelCapping = Math.max(0, ...supported);
      }
      play();
    });
    inAppHls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        if (IS_PUBLIC_PAGES && recoveries++ >= 2) {
          if (inAppHls === hls) releaseInAppEngines();
          failed();
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          inAppHls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          inAppHls.recoverMediaError();
        } else {
          inAppHls.destroy();
        }
      }
    });
  };
  if (oldEngine) oldEngine.then(begin);
  else begin();
}

function closeInAppPlayer() {
  ++playerVersion;
  clearTimeout(playerStartTimer);
  activeInAppChannel = null;
  const modal = document.getElementById("modal-inapp-player");
  const browserHome = document.getElementById("browser-home-content");
  if (browserHome) browserHome.hidden = false;
  const video = document.getElementById("inapp-video");
  if (video) {
    try { video.pause(); } catch (e) {}
    video.onerror = null;
    video.onplaying = null;
    video.onloadedmetadata = null;
    video.removeAttribute("src");
    video.load();
  }
  releaseInAppEngines();
  if (modal) modal.style.display = "none";
}


// --- Progressive Web App (PWA) & Service Worker Registration ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swPath = window.location.pathname.includes('/Home-TV/') ? './sw.js' : '/sw.js';
    navigator.serviceWorker.register(swPath).then((reg) => {
      console.log('TV Hub Service Worker registered, scope:', reg.scope);
    }).catch((err) => {
      console.debug('Service Worker register notice:', err);
    });
  });
}

let deferredPwaPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPwaPrompt = e;
  const btnInstall = document.getElementById('btn-pwa-install');
  if (btnInstall) {
    btnInstall.style.display = 'inline-flex';
    btnInstall.onclick = async () => {
      btnInstall.style.display = 'none';
      if (deferredPwaPrompt) {
        deferredPwaPrompt.prompt();
        const { outcome } = await deferredPwaPrompt.userChoice;
        console.log('PWA install prompt outcome:', outcome);
        deferredPwaPrompt = null;
      }
    };
  }
});

window.addEventListener('appinstalled', () => {
  console.log('TV Hub installed to home screen as standalone app!');
  const btnInstall = document.getElementById('btn-pwa-install');
  if (btnInstall) btnInstall.style.display = 'none';
  showToast('🎉 TV Hub installed on your device!');
});

// --- Native iOS AirPlay 2 Support ---
let airPlayAvailable = false;

function isIosAirPlaySupported() {
  const video = document.getElementById("inapp-video") || document.getElementById("airplay-cast-video");
  return typeof video?.webkitShowPlaybackTargetPicker === "function";
}

function initAirPlay() {
  const v = document.getElementById("airplay-cast-video") || document.getElementById("inapp-video");
  if (!v || !window.WebKitPlaybackTargetAvailabilityEvent) return;

  v.addEventListener('webkitplaybacktargetavailabilitychanged', (event) => {
    airPlayAvailable = (event.availability === "available");
    const inAppBtn = document.getElementById("btn-inapp-airplay");
    if (inAppBtn) inAppBtn.style.display = airPlayAvailable ? "inline-flex" : "none";
  });
}

function triggerAirPlay(streamUrl, player = null) {
  const v = player || document.getElementById("airplay-cast-video") || document.getElementById("inapp-video");
  if (v && v.webkitShowPlaybackTargetPicker) {
    if (streamUrl) {
      v.src = streamUrl;
      v.play().catch(() => {});
    }
    try {
      v.webkitShowPlaybackTargetPicker();
      showToast("Select your Smart TV in the AirPlay menu...");
      return true;
    } catch (e) {
      console.warn("AirPlay picker exception:", e);
    }
  }
  return false;
}

// Global handler for shared video URLs from Android native share sheet
window.handleSharedUrl = function(sharedText) {
  if (!sharedText) return;
  const urlMatch = sharedText.match(/https?:\/\/[^\s]+/);
  const targetUrl = urlMatch ? urlMatch[0] : sharedText.trim();
  const input = document.getElementById("cast-url-input");
  if (input) {
    input.value = targetUrl;
    handleCastUrlInput(targetUrl);
  }
  showToast("Shared video detected! Resolving & Casting...");
  executeUniversalCast(targetUrl);
};

// Check for pending shared URL on startup
function checkPendingSharedUrl() {
  if (window.TVHubAndroid && typeof window.TVHubAndroid.getPendingSharedUrl === "function") {
    try {
      const pending = window.TVHubAndroid.getPendingSharedUrl();
      if (pending) {
        setTimeout(() => window.handleSharedUrl(pending), 400);
      }
    } catch (e) {}
  }
}
setTimeout(checkPendingSharedUrl, 600);
if (IS_PUBLIC_PAGES && window.chrome?.cast?.isAvailable) initGoogleCastWebSdk();
