// ALFRED — web app
// Saisie et consultation : Aujourd'hui, Alfred, Mémoire, Tâches, Agenda, Projets, Réglages.
// Alfred (Gemini, côté serveur) discute, note et programme des rappels : tout ce qu'il crée reste dans ALFRED.
// Gmail et Google Tasks sont lus par le serveur, en lecture seule, et rangés par espace (Perso, GEXIA…).
// Tout le contenu saisi est inséré dans le DOM comme texte (jamais comme HTML).
"use strict";

(() => {
  const VERSION = "0.8.0";
  const PASSWORD_MIN = 12;
  const LOCALE = "fr-FR";
  const CACHE_KEY = "alfred-cache-v1";
  const QUEUE_KEY = "alfred-queue-v1";
  const FEED_KEY = "alfred-feed-v1";

  const config = window.ALFRED_CONFIG;
  // Versions JARVIS : session, cache et notes en attente sont repris sous le nouveau nom, une seule fois.
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("jarvis-")) continue;
      const renamed = "alfred-" + key.slice("jarvis-".length);
      if (localStorage.getItem(renamed) === null) localStorage.setItem(renamed, localStorage.getItem(key));
      localStorage.removeItem(key);
    }
  } catch {
    // Stockage indisponible : rien à reprendre.
  }

  // Flux du serveur (météo, marchés, crypto, actualités), lu avec la session de l'app.
  const FEED_URL = config.url + "/functions/v1/widget-feed";
  // Connexion des comptes Google (lecture seule), gérée par le serveur.
  const GOOGLE_URL = config.url + "/functions/v1/google-oauth";
  const SCOPE_GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
  const SCOPE_TASKS = "https://www.googleapis.com/auth/tasks.readonly";
  const KNOWN_SPACES = ["Perso", "GEXIA", "SALTBURN CAPITAL"];
  // Briefing de 07h00, notification « Briefing prêt » et Alfred (route /chat) : fonction « briefing » du serveur.
  const BRIEFING_URL = config.url + "/functions/v1/briefing";
  const sb = window.supabase.createClient(config.url, config.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "implicit", storageKey: "alfred-auth" },
  });

  const CATEGORIES = [
    ["idee", "Idée"],
    ["remarque", "Remarque"],
    ["information", "Information"],
    ["achat", "Achat à envisager"],
    ["projet_futur", "Projet futur"],
    ["rappel", "Rappel"],
    ["question", "Question"],
    ["a_consulter", "À consulter"],
    ["ne_pas_oublier", "À ne pas oublier"],
  ];
  const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);
  const PRIORITY_LABEL = { 1: "Haute", 2: "Normale", 3: "Basse" };
  const PROJECT_COLORS = ["#C8B07A", "#8FA7C9", "#5E9E7E", "#A99BC9", "#9E998F", "#C96A5C", "#6FA3A8"];

  const TABS = [
    { id: "aujourdhui", label: "Aujourd'hui", icon: "sun" },
    { id: "alfred", label: "Alfred", icon: "alfred" },
    { id: "memoire", label: "Mémoire", icon: "tray" },
    { id: "taches", label: "Tâches", icon: "check" },
    { id: "agenda", label: "Agenda", icon: "calendar" },
    { id: "plus", label: "Plus", icon: "dots" },
  ];
  const SUBVIEWS = { projets: "plus", marches: "plus", actualites: "plus", reglages: "plus" };
  // Ancres utilisées par le widget et par les anciennes versions.
  const ALIASES = { assistant: "alfred", discussion: "alfred", briefing: "aujourdhui", meteo: "aujourdhui", emails: "aujourdhui", notes: "memoire", priorites: "taches", crypto: "marches" };

  const state = {
    session: null,
    data: emptyData(),
    syncedAt: null,
    feed: null,
    feedError: null,
    offline: !navigator.onLine,
    loading: false,
    chat: emptyChat(),
    ui: {
      loginStep: "password",
      loginNotice: "",
      passwordSetup: null,
      loginEmail: "",
      memoryFilter: "inbox",
      taskFilter: "open",
      taskProject: "all",
      taskSpace: "all",
      googleBusy: false,
      profileBusy: false,
      pushBusy: false,
      pushChecked: false,
      pushEndpoint: null,
      sheet: null,
      newToken: null,
      chatDraft: "",
      chatScroll: false,
    },
  };

  function emptyChat() {
    return { messages: [], loaded: false, loading: false, sending: false, error: null };
  }

  function emptyData() {
    return { profile: null, projects: [], tasks: [], memory: [], events: [], calendarSyncedAt: null, briefing: null, tokens: [], location: null, googleAccounts: [], pushSubscriptions: [] };
  }

  // -------------------------------------------------------------------------
  // Outils
  // -------------------------------------------------------------------------

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") el.className = value;
        else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
        else if (key === "value") el.value = value;
        else if (key === "checked") el.checked = Boolean(value);
        else el.setAttribute(key, value === true ? "" : String(value));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    sun: ["M12 4V2", "M12 22v-2", "M4 12H2", "M22 12h-2", "M5.6 5.6 4.2 4.2", "M19.8 19.8l-1.4-1.4", "M5.6 18.4l-1.4 1.4", "M19.8 4.2l-1.4 1.4", "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
    tray: ["M3 13h5l1.5 3h5L16 13h5", "M5 5h14l2 8v6H3v-6z"],
    check: ["M4 4h16v16H4z", "M8 12l3 3 5-6"],
    calendar: ["M4 6h16v14H4z", "M4 10h16", "M8 3v4", "M16 3v4"],
    dots: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
    plus: ["M12 5v14", "M5 12h14"],
    refresh: ["M20 11a8 8 0 1 0-2.3 5.7", "M20 5v6h-6"],
    mic: ["M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3"],
    chevron: ["M9 6l6 6-6 6"],
    alfred: ["M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M8.5 10.5h.01", "M12 10.5h.01", "M15.5 10.5h.01"],
    send: ["M12 19V5", "M6 11l6-6 6 6"],
  };

  function icon(name, size = 22) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", name === "dots" ? "3" : "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const d of ICONS[name] || []) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const todayYmd = () => ymd(new Date());
  const offsetYmd = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return ymd(date);
  };
  const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const fmtLongDate = (date) =>
    capitalize(date.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" }));
  const fmtDayMonth = (value) => {
    const date = value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value);
    return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
  };

  function dayLabel(ymdValue) {
    if (ymdValue === todayYmd()) return "Aujourd'hui";
    if (ymdValue === offsetYmd(1)) return "Demain";
    if (ymdValue === offsetYmd(-1)) return "Hier";
    return fmtLongDate(new Date(`${ymdValue}T12:00:00`));
  }

  // Une date (AAAA-MM-JJ) et une heure (HH:MM) locales vers un instant ISO.
  function localIso(dateValue, timeValue) {
    const [y, m, d] = dateValue.split("-").map(Number);
    const [hh, mm] = (timeValue || "18:00").split(":").map(Number);
    return new Date(y, m - 1, d, hh, mm).toISOString();
  }

  function isOverdue(task) {
    return task.status !== "done" && task.due_at && new Date(task.due_at) < new Date();
  }

  function sortTasks(a, b) {
    const overdue = Number(Boolean(isOverdue(b))) - Number(Boolean(isOverdue(a)));
    if (overdue) return overdue;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const dueA = a.due_at ? Date.parse(a.due_at) : Infinity;
    const dueB = b.due_at ? Date.parse(b.due_at) : Infinity;
    if (dueA !== dueB) return dueA - dueB;
    return Date.parse(a.created_at) - Date.parse(b.created_at);
  }

  function projectById(id) {
    return state.data.projects.find((project) => project.id === id) || null;
  }

  function errorText(error) {
    const message = String((error && error.message) || error || "");
    const code = String((error && error.code) || "");
    if (!navigator.onLine || /fetch|network|Failed to/i.test(message)) return "Connexion impossible. Réessayez quand le réseau sera revenu.";
    if (/row-level security|permission denied/i.test(message)) return "Action refusée par le serveur.";
    if (code === "invalid_credentials" || /Invalid login credentials/i.test(message)) return "Email ou mot de passe incorrect.";
    if (code === "email_not_confirmed" || /Email not confirmed/i.test(message)) return "Adresse pas encore confirmée : utilisez « Première connexion ou mot de passe oublié ».";
    if (/rate.?limit|too many/i.test(code + " " + message) || (error && error.status === 429)) return "Trop de demandes d'affilée. Réessayez dans une heure.";
    if (code === "same_password" || /should be different/i.test(message)) return "Le nouveau mot de passe doit être différent de l'ancien.";
    if (code === "weak_password" || /Password should/i.test(message)) return `Mot de passe refusé : ${PASSWORD_MIN} caractères minimum.`;
    if (code === "session_not_found" || /Auth session missing/i.test(message)) return "Session expirée. Reconnectez-vous.";
    return message || "Une erreur est survenue.";
  }

  let toastTimer = null;
  function toast(message, kind = "info") {
    let el = document.getElementById("toast");
    if (!el) {
      el = h("div", { id: "toast", role: "status", "aria-live": "polite" });
      document.body.append(el);
    }
    el.textContent = message;
    el.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = "toast";
    }, 3200);
  }

  async function run(request, success) {
    const { data, error } = await request;
    if (error) {
      toast(errorText(error), "error");
      throw error;
    }
    if (success) toast(success);
    return data;
  }

  // Bouton à confirmer d'un second toucher (évite les fenêtres de confirmation).
  function confirmButton(label, confirmLabel, action, className = "btn danger small") {
    let armed = false;
    let timer = null;
    const button = h("button", {
      type: "button",
      class: className,
      onclick: async () => {
        if (!armed) {
          armed = true;
          button.textContent = confirmLabel;
          button.classList.add("armed");
          timer = setTimeout(() => {
            armed = false;
            button.textContent = label;
            button.classList.remove("armed");
          }, 3500);
          return;
        }
        clearTimeout(timer);
        button.disabled = true;
        try {
          await action();
        } finally {
          button.disabled = false;
        }
      },
    }, label);
    return button;
  }

  // -------------------------------------------------------------------------
  // Cache local et file d'attente hors ligne
  // -------------------------------------------------------------------------

  function saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ syncedAt: state.syncedAt, data: state.data }));
      if (state.feed) localStorage.setItem(FEED_KEY, JSON.stringify(state.feed));
    } catch {
      // Stockage plein ou indisponible : l'app fonctionne sans cache.
    }
  }

  function loadCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached && cached.data) {
        state.data = { ...emptyData(), ...cached.data };
        state.syncedAt = cached.syncedAt;
      }
      const feed = JSON.parse(localStorage.getItem(FEED_KEY) || "null");
      if (feed && feed.version >= 2) state.feed = feed;
    } catch {
      // Cache illisible : ignoré.
    }
  }

  function readQueue() {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function writeQueue(queue) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
      // Ignoré.
    }
  }

  async function flushQueue() {
    const queue = readQueue();
    if (!queue.length || !navigator.onLine || !state.session) return;
    const remaining = [];
    for (const item of queue) {
      const { error } = await sb.from("memory_items").insert(item);
      if (error) remaining.push(item);
    }
    writeQueue(remaining);
    if (remaining.length < queue.length) toast(`${queue.length - remaining.length} note(s) hors ligne envoyée(s)`);
  }

  // -------------------------------------------------------------------------
  // Données
  // -------------------------------------------------------------------------

  async function loadAll() {
    if (!state.session) return;
    state.loading = true;
    render();
    try {
      await flushQueue();
      const feedTask = loadFeed();
      const chatTask = loadChat();
      const results = await Promise.all([
        sb.from("profiles").select("*").maybeSingle(),
        sb.from("projects").select("*").order("position").order("name"),
        sb.from("tasks").select("*").order("created_at", { ascending: false }).limit(500),
        sb.from("memory_items").select("*").order("created_at", { ascending: false }).limit(500),
        sb.from("device_calendars").select("events, synced_at").maybeSingle(),
        sb.from("briefings").select("*").order("briefing_date", { ascending: false }).order("version", { ascending: false }).limit(1).maybeSingle(),
        sb.from("widget_tokens").select("id, label, created_at, last_used_at, revoked_at").order("created_at", { ascending: false }),
        sb.from("user_locations").select("place, updated_at").maybeSingle(),
        sb.from("google_accounts").select("id, email, space, scopes, status, connected_at, synced_at, last_error").order("connected_at"),
        sb.from("push_subscriptions").select("id, endpoint, device, created_at, last_sent_at, last_status").order("created_at"),
      ]);
      const failed = results.find((result) => result.error);
      if (failed) throw failed.error;
      const [profile, projects, tasks, memory, calendar, briefing, tokens, location, googleAccounts, pushSubscriptions] = results.map((result) => result.data);
      state.data = {
        profile,
        projects: projects || [],
        tasks: tasks || [],
        memory: memory || [],
        events: deviceEvents(calendar),
        calendarSyncedAt: calendar ? calendar.synced_at : null,
        briefing,
        tokens: tokens || [],
        location,
        googleAccounts: googleAccounts || [],
        pushSubscriptions: pushSubscriptions || [],
      };
      await feedTask;
      await chatTask;
      state.syncedAt = new Date().toISOString();
      state.offline = false;
      saveCache();
    } catch (error) {
      state.offline = !navigator.onLine;
      toast(errorText(error), "error");
    } finally {
      state.loading = false;
      render();
    }
  }

  async function accessToken() {
    const { data } = await sb.auth.getSession();
    return (data && data.session && data.session.access_token) || null;
  }

  // Flux du serveur : en cas d'échec, la dernière version reçue reste affichée avec son heure.
  async function loadFeed() {
    try {
      const token = await accessToken();
      if (!token) return;
      const response = await fetch(FEED_URL, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!response.ok) throw new Error(`Serveur ALFRED : réponse ${response.status}`);
      const feed = await response.json();
      if (!feed || typeof feed.version !== "number" || feed.version < 2) throw new Error("Serveur ALFRED : réponse inattendue");
      state.feed = feed;
      state.feedError = null;
    } catch (error) {
      state.feedError = errorText(error);
    }
  }

  // -------------------------------------------------------------------------
  // Alfred : conversation lue dans la base (RLS), réponses rédigées par le serveur
  // -------------------------------------------------------------------------

  const CHAT_MAX = 1000;

  async function loadChat() {
    if (!state.session || state.chat.sending) return;
    state.chat.loading = true;
    const { data, error } = await sb
      .from("assistant_messages")
      .select("id, role, content, actions, sources, created_at")
      .order("created_at", { ascending: false })
      .limit(60);
    state.chat.loading = false;
    if (error || state.chat.sending) return;
    const messages = (data || []).reverse();
    if (messages.length !== state.chat.messages.length) state.ui.chatScroll = true;
    state.chat.messages = messages;
    state.chat.loaded = true;
  }

  // Après une action d'Alfred (note, rappel, « fait ») : la Mémoire est relue.
  async function refreshMemory() {
    const { data, error } = await sb.from("memory_items").select("*").order("created_at", { ascending: false }).limit(500);
    if (error) return;
    state.data.memory = data || [];
    saveCache();
  }

  async function sendToAlfred(text) {
    const message = String(text || "").trim();
    if (!message || state.chat.sending) return;
    if (message.length > CHAT_MAX) {
      state.chat.error = "Message trop long : 1 000 caractères au plus.";
      render();
      return;
    }
    if (!navigator.onLine) {
      state.chat.error = "Hors ligne : Alfred vous répondra au retour du réseau.";
      render();
      return;
    }
    const pending = { id: `local-${Date.now()}`, role: "user", content: message, actions: [], sources: [], created_at: new Date().toISOString() };
    state.chat.messages.push(pending);
    state.chat.sending = true;
    state.chat.error = null;
    state.ui.chatDraft = "";
    state.ui.chatScroll = true;
    render();
    try {
      const token = await accessToken();
      if (!token) throw Object.assign(new Error("Session expirée. Reconnectez-vous."), { status: 401 });
      const response = await fetch(`${BRIEFING_URL}/chat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok || !body || typeof body.reply !== "string") {
        const fallback = response.status === 401 ? "Session expirée. Reconnectez-vous." : `Alfred ne répond pas pour l'instant (erreur ${response.status}).`;
        throw Object.assign(new Error((body && typeof body.error === "string" && body.error) || fallback), { status: response.status });
      }
      const actions = Array.isArray(body.actions) ? body.actions : [];
      state.chat.messages.push({
        id: `local-${Date.now()}-a`,
        role: "assistant",
        content: body.reply,
        actions,
        sources: Array.isArray(body.sources) ? body.sources : [],
        created_at: typeof body.at === "string" ? body.at : new Date().toISOString(),
      });
      if (actions.length) await refreshMemory();
    } catch (error) {
      // Message rendu à la zone de saisie : rien n'est perdu.
      state.chat.messages = state.chat.messages.filter((item) => item !== pending);
      state.ui.chatDraft = message;
      state.chat.error = error && error.status ? error.message : errorText(error);
    } finally {
      state.chat.sending = false;
      state.ui.chatScroll = true;
      render();
    }
  }

  async function clearChat() {
    const { error } = await sb.from("assistant_messages").delete().eq("user_id", state.session.user.id);
    if (error) {
      toast(errorText(error), "error");
      return;
    }
    state.chat.messages = [];
    state.chat.error = null;
    toast("Conversation effacée");
    render();
  }

  // Relier un compte Google : le serveur prépare la demande, puis Google affiche son écran de consentement.
  // Au retour, une page d'ALFRED indique le résultat ; l'app se met à jour quand on y revient.
  async function startGoogle(space) {
    if (state.ui.googleBusy) return;
    state.ui.googleBusy = true;
    render();
    try {
      const token = await accessToken();
      if (!token) throw new Error("Session expirée. Reconnectez-vous.");
      const response = await fetch(`${GOOGLE_URL}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ space }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.url !== "string" || !data.url.startsWith("https://accounts.google.com/")) {
        throw new Error(data.error || `Serveur ALFRED : réponse ${response.status}`);
      }
      location.assign(data.url);
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      state.ui.googleBusy = false;
      render();
    }
  }

  // Formule d'appel du briefing (« Bonjour Monsieur SEMIN »), rangée dans le profil.
  async function saveDisplayName(event) {
    event.preventDefault();
    const input = event.target.querySelector("input[name=display_name]");
    const value = input.value.replace(/\s+/g, " ").trim().slice(0, 60);
    state.ui.profileBusy = true;
    render();
    try {
      const userId = state.session && state.session.user && state.session.user.id;
      const { data, error } = await sb.from("profiles").update({ display_name: value || null }).eq("user_id", userId).select("*").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Profil introuvable");
      state.data.profile = data;
      saveCache();
      toast(value ? "Formule d'appel enregistrée" : "Formule d'appel retirée");
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      state.ui.profileBusy = false;
      render();
    }
  }

  // Notifications (Web Push) : l'iPhone les accepte pour une web app ouverte depuis l'écran d'accueil.
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  function b64UrlToBytes(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "===".slice((base64.length + 3) % 4));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }

  function bytesToB64Url(buffer) {
    let binary = "";
    for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function deviceLabel() {
    const agent = navigator.userAgent || "";
    if (/iPhone/.test(agent)) return "iPhone";
    if (/iPad/.test(agent)) return "iPad";
    if (/Macintosh/.test(agent)) return "Mac";
    return "Navigateur";
  }

  // Abonnement de cet appareil, lu une fois à l'ouverture des Réglages.
  async function checkPush() {
    state.ui.pushChecked = true;
    if (!pushSupported()) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      state.ui.pushEndpoint = subscription ? subscription.endpoint : null;
    } catch {
      state.ui.pushEndpoint = null;
    }
    render();
  }

  async function reloadPushSubscriptions() {
    const { data, error } = await sb.from("push_subscriptions").select("id, endpoint, device, created_at, last_sent_at, last_status").order("created_at");
    if (!error) state.data.pushSubscriptions = data || [];
  }

  async function enablePush() {
    if (state.ui.pushBusy || !pushSupported()) return;
    // Autorisation demandée tout de suite, pendant le toucher (exigé par l'iPhone).
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      toast(permission === "denied" ? "Notifications refusées : réactivez-les dans les Réglages de l'iPhone." : "Notification non autorisée.", "error");
      render();
      return;
    }
    state.ui.pushBusy = true;
    render();
    try {
      const token = await accessToken();
      if (!token) throw new Error("Session expirée. Reconnectez-vous.");
      const response = await fetch(`${BRIEFING_URL}/vapid`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.publicKey !== "string") throw new Error(data.error || `Serveur ALFRED : réponse ${response.status}`);
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      const key = subscription && subscription.options && subscription.options.applicationServerKey;
      if (subscription && (!key || bytesToB64Url(key) !== data.publicKey)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64UrlToBytes(data.publicKey) });
      const json = subscription.toJSON();
      await sb.from("push_subscriptions").delete().eq("endpoint", json.endpoint);
      const { error } = await sb.from("push_subscriptions").insert({
        user_id: state.session.user.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        device: deviceLabel(),
      });
      if (error) throw error;
      state.ui.pushEndpoint = json.endpoint;
      await reloadPushSubscriptions();
      toast("Notification activée sur cet appareil");
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      state.ui.pushBusy = false;
      render();
    }
  }

  async function testPush() {
    try {
      const token = await accessToken();
      if (!token) throw new Error("Session expirée. Reconnectez-vous.");
      const response = await fetch(`${BRIEFING_URL}/test`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.push) throw new Error(data.error || `Serveur ALFRED : réponse ${response.status}`);
      toast(data.push.sent ? "Notification d'essai envoyée" : "Aucun appareil n'a reçu l'essai : réactivez la notification.", data.push.sent ? "info" : "error");
      await reloadPushSubscriptions();
      render();
    } catch (error) {
      toast(errorText(error), "error");
    }
  }

  async function disablePush() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      const endpoint = subscription ? subscription.endpoint : state.ui.pushEndpoint;
      if (subscription) await subscription.unsubscribe();
      if (endpoint) await sb.from("push_subscriptions").delete().eq("endpoint", endpoint);
      state.ui.pushEndpoint = null;
      await reloadPushSubscriptions();
      toast("Notification désactivée sur cet appareil");
    } catch (error) {
      toast(errorText(error), "error");
    }
    render();
  }

  // Retirer un compte : le serveur retire l'accès chez Google, puis efface le compte et son jeton.
  async function disconnectGoogle(account) {
    try {
      const token = await accessToken();
      if (!token) throw new Error("Session expirée. Reconnectez-vous.");
      const response = await fetch(`${GOOGLE_URL}/disconnect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: account.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || `Serveur ALFRED : réponse ${response.status}`);
      state.data.googleAccounts = state.data.googleAccounts.filter((item) => item.id !== account.id);
      toast(data.revoked ? "Compte retiré, accès Google supprimé" : "Compte retiré d'ALFRED. Google n'a pas confirmé : vérifiez les accès dans votre compte Google.");
      await loadFeed();
      saveCache();
      render();
    } catch (error) {
      toast(errorText(error), "error");
    }
  }

  // Efface ce que le widget a envoyé : dernière position (et sa météo) et agenda synchronisé.
  async function clearDeviceData() {
    const user = state.session && state.session.user;
    if (!user) return;
    await run(sb.from("user_locations").delete().eq("user_id", user.id));
    await run(sb.from("device_calendars").delete().eq("user_id", user.id), "Données du widget effacées");
    state.data.location = null;
    state.data.events = [];
    state.data.calendarSyncedAt = null;
    if (state.feed) state.feed = { ...state.feed, weather: null, location: null };
    saveCache();
    render();
  }

  async function addMemory({ content, category, review_on, origin }) {
    const row = { content, category: category || null, review_on: review_on || null, origin: origin || "saisie" };
    if (!navigator.onLine) {
      const queue = readQueue();
      queue.push(row);
      writeQueue(queue);
      state.data.memory.unshift({ ...row, id: `local-${Date.now()}`, status: "inbox", created_at: new Date().toISOString(), pending: true });
      toast("Hors ligne : la note sera envoyée au retour du réseau.");
      render();
      return;
    }
    const data = await run(sb.from("memory_items").insert(row).select().single(), "Ajouté à la mémoire");
    state.data.memory.unshift(data);
    saveCache();
    render();
  }

  async function updateMemory(id, patch, success) {
    const data = await run(sb.from("memory_items").update(patch).eq("id", id).select().single(), success);
    state.data.memory = state.data.memory.map((item) => (item.id === id ? data : item));
    saveCache();
    render();
  }

  async function deleteMemory(id) {
    await run(sb.from("memory_items").delete().eq("id", id), "Note supprimée");
    state.data.memory = state.data.memory.filter((item) => item.id !== id);
    saveCache();
    render();
  }

  async function saveTask(values, id) {
    if (id) {
      const data = await run(sb.from("tasks").update(values).eq("id", id).select().single(), "Tâche enregistrée");
      state.data.tasks = state.data.tasks.map((task) => (task.id === id ? data : task));
    } else {
      const data = await run(sb.from("tasks").insert(values).select().single(), "Tâche ajoutée");
      state.data.tasks.unshift(data);
    }
    saveCache();
    render();
  }

  async function toggleTask(task) {
    const done = task.status !== "done";
    await saveTask({ status: done ? "done" : "todo", completed_at: done ? new Date().toISOString() : null }, task.id);
  }

  async function deleteTask(id) {
    await run(sb.from("tasks").delete().eq("id", id), "Tâche supprimée");
    state.data.tasks = state.data.tasks.filter((task) => task.id !== id);
    saveCache();
    render();
  }

  // Agenda envoyé par le widget depuis le calendrier de l'iPhone (comptes Google inclus), en lecture seule.
  function deviceEvents(calendar) {
    const list = calendar && Array.isArray(calendar.events) ? calendar.events : [];
    return list
      .filter((event) => event && typeof event.start === "string")
      .map((event) => ({
        title: String(event.title || "Sans titre"),
        starts_at: event.start,
        ends_at: event.end || null,
        all_day: event.allDay === true,
        location: event.location || null,
        calendar: event.calendar || null,
      }))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || Number(b.all_day) - Number(a.all_day));
  }

  // Un rendez-vous reste affiché jusqu'à sa fin (journée entière : jusqu'à minuit).
  function notFinished(event) {
    const end = event.ends_at ? Date.parse(event.ends_at) : Date.parse(event.starts_at) + 3600000;
    return end > Date.now();
  }

  async function addProject(name, color) {
    const position = Math.max(0, ...state.data.projects.map((project) => project.position || 0)) + 1;
    const data = await run(sb.from("projects").insert({ name, color, position }).select().single(), "Projet créé");
    state.data.projects.push(data);
    saveCache();
    render();
  }

  async function updateProject(id, patch, success) {
    const data = await run(sb.from("projects").update(patch).eq("id", id).select().single(), success);
    state.data.projects = state.data.projects.map((project) => (project.id === id ? data : project));
    saveCache();
    render();
  }

  async function createWidgetToken() {
    const token = await run(sb.rpc("create_widget_token", { p_label: "iPhone" }));
    state.ui.newToken = token;
    const tokens = await run(sb.from("widget_tokens").select("id, label, created_at, last_used_at, revoked_at").order("created_at", { ascending: false }));
    state.data.tokens = tokens || [];
    render();
  }

  async function revokeToken(id) {
    await run(sb.from("widget_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", id), "Jeton révoqué");
    state.data.tokens = state.data.tokens.map((token) => (token.id === id ? { ...token, revoked_at: new Date().toISOString() } : token));
    render();
  }

  async function exportData() {
    const tables = ["profiles", "projects", "tasks", "memory_items", "events", "briefings", "user_locations", "device_calendars", "google_accounts", "push_subscriptions"];
    const results = await Promise.all(tables.map((table) => sb.from(table).select("*")));
    const failed = results.find((result) => result.error);
    if (failed) {
      toast(errorText(failed.error), "error");
      return;
    }
    const payload = { exported_at: new Date().toISOString(), application: `ALFRED ${VERSION}` };
    tables.forEach((table, i) => {
      payload[table] = results[i].data;
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = h("a", { href: URL.createObjectURL(blob), download: `alfred-export-${todayYmd()}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    toast("Export prêt");
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  function currentRoute() {
    const raw = decodeURIComponent(location.hash.replace(/^#/, "")) || "aujourdhui";
    const route = ALIASES[raw] || raw;
    if (TABS.some((tab) => tab.id === route) || SUBVIEWS[route]) return route;
    return "aujourdhui";
  }

  function go(route) {
    if (location.hash !== `#${route}`) location.hash = route;
    else render();
  }

  // -------------------------------------------------------------------------
  // Éléments communs
  // -------------------------------------------------------------------------

  function syncLine() {
    if (state.loading) return h("p", { class: "sync" }, "Synchronisation…");
    if (!state.syncedAt) return h("p", { class: "sync" }, "Pas encore synchronisé");
    const when = fmtTime(state.syncedAt);
    if (state.offline) return h("p", { class: "sync warn" }, `Hors ligne · données de ${when}`);
    return h("p", { class: "sync" }, `Synchronisé à ${when}`);
  }

  function header(title, subtitle) {
    return h("header", { class: "top" },
      h("div", { class: "top-row" },
        h("span", { class: "logo" }, "ALFRED"),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Actualiser", onclick: () => loadAll() }, icon("refresh", 20)),
      ),
      h("h1", null, title),
      subtitle ? h("p", { class: "subtitle" }, subtitle) : null,
      syncLine(),
    );
  }

  function tabBar(active) {
    const tabActive = SUBVIEWS[active] || active;
    return h("nav", { class: "tabs", "aria-label": "Rubriques" },
      TABS.map((tab) =>
        h("a", { href: `#${tab.id}`, class: `tab${tab.id === tabActive ? " active" : ""}`, "aria-current": tab.id === tabActive ? "page" : null },
          icon(tab.icon), h("span", null, tab.label)),
      ),
    );
  }

  function card(title, meta, ...children) {
    return h("section", { class: "card" },
      title ? h("div", { class: "card-head" }, h("h2", null, title), meta ? h("span", { class: "meta" }, meta) : null) : null,
      children,
    );
  }

  function empty(text) {
    return h("p", { class: "empty" }, text);
  }

  function segmented(options, value, onChange) {
    return h("div", { class: "segmented", role: "tablist" },
      options.map(([key, label]) =>
        h("button", { type: "button", role: "tab", "aria-selected": key === value ? "true" : "false", class: key === value ? "on" : "", onclick: () => onChange(key) }, label),
      ),
    );
  }

  function field(label, control, hint) {
    return h("label", { class: "field" }, h("span", { class: "field-label" }, label), control, hint ? h("span", { class: "hint" }, hint) : null);
  }

  function projectOptions(selected) {
    return [
      h("option", { value: "", selected: !selected }, "Aucun projet"),
      ...state.data.projects
        .filter((project) => !project.archived || project.id === selected)
        .map((project) => h("option", { value: String(project.id), selected: project.id === selected }, project.name)),
    ];
  }

  function categoryOptions(selected) {
    return [
      h("option", { value: "", selected: !selected }, "Sans catégorie"),
      ...CATEGORIES.map(([key, label]) => h("option", { value: key, selected: key === selected }, label)),
    ];
  }

  function dot(color) {
    const el = h("span", { class: "dot" });
    el.style.background = color;
    return el;
  }

  // -------------------------------------------------------------------------
  // Saisie rapide (Mémoire)
  // -------------------------------------------------------------------------

  function quickCapture({ compact = false } = {}) {
    let reviewChoice = "";
    let origin = "saisie";
    const textarea = h("textarea", {
      rows: compact ? 2 : 3,
      maxlength: 5000,
      placeholder: "Une idée, un rappel, une chose à ne pas oublier…",
      "aria-label": "Nouvelle note",
      oninput: () => {
        textarea.style.height = "auto";
        textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`;
      },
    });
    const category = h("select", { "aria-label": "Catégorie" }, categoryOptions(""));
    const dateInput = h("input", { type: "date", class: "hidden", "aria-label": "Date de consultation", min: todayYmd() });
    const reviewButtons = [
      ["", "Sans date"],
      [todayYmd(), "Aujourd'hui"],
      [offsetYmd(1), "Demain"],
      ["custom", "Date…"],
    ].map(([value, label]) => {
      const button = h("button", { type: "button", class: value === "" ? "chip on" : "chip" }, label);
      button.addEventListener("click", () => {
        reviewChoice = value;
        for (const other of reviewButtons) other.classList.toggle("on", other === button);
        dateInput.classList.toggle("hidden", value !== "custom");
        if (value === "custom") dateInput.focus();
      });
      return button;
    });

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const micButton = Recognition
      ? h("button", {
          type: "button",
          class: "icon-btn",
          "aria-label": "Dicter",
          onclick: () => {
            const recognition = new Recognition();
            recognition.lang = "fr-FR";
            recognition.interimResults = false;
            recognition.onresult = (event) => {
              const transcript = Array.from(event.results).map((result) => result[0].transcript).join(" ");
              textarea.value = `${textarea.value ? `${textarea.value} ` : ""}${transcript}`.trim();
              origin = "dictee";
              textarea.dispatchEvent(new Event("input"));
            };
            recognition.onerror = () => toast("Dictée indisponible : utilisez le micro du clavier.", "error");
            recognition.start();
            toast("Parlez…");
          },
        }, icon("mic", 20))
      : null;

    const form = h("form", {
      class: "capture",
      onsubmit: async (event) => {
        event.preventDefault();
        const content = textarea.value.trim();
        if (!content) {
          textarea.focus();
          return;
        }
        const review_on = reviewChoice === "custom" ? dateInput.value || null : reviewChoice || null;
        const submit = form.querySelector("button[type=submit]");
        submit.disabled = true;
        try {
          await addMemory({ content, category: category.value || null, review_on, origin });
        } finally {
          submit.disabled = false;
        }
      },
    },
      h("div", { class: "capture-row" }, textarea, micButton),
      compact ? null : h("div", { class: "chips" }, reviewButtons, dateInput),
      compact ? null : field("Catégorie (facultative)", category),
      h("div", { class: "capture-actions" },
        h("span", { class: "hint" }, compact ? "" : "Astuce : le micro du clavier permet aussi de dicter."),
        h("button", { type: "submit", class: "btn primary" }, "Ajouter"),
      ),
    );
    return form;
  }

  // -------------------------------------------------------------------------
  // Vues
  // -------------------------------------------------------------------------

  function memoryRow(item, { actions = true } = {}) {
    const meta = [
      item.category ? CATEGORY_LABEL[item.category] : null,
      item.origin === "alfred" ? `Notée par Alfred le ${fmtDayMonth(item.created_at)}` : `Ajoutée le ${fmtDayMonth(item.created_at)}`,
      item.remind_at
        ? `Rappel ${fmtReminder(item.remind_at)}${item.reminded_at ? " · envoyé" : ""}`
        : item.review_on ? `À revoir : ${dayLabel(item.review_on).toLowerCase()}` : null,
      item.pending ? "En attente de réseau" : null,
    ].filter(Boolean).join(" · ");
    return h("li", { class: "row" },
      h("button", { type: "button", class: "row-main", onclick: actions && !item.pending ? () => openSheet("memory", item.id) : null },
        h("span", { class: "row-title" }, item.content),
        h("span", { class: "row-meta" }, meta),
      ),
    );
  }

  function taskRow(task) {
    const project = task.project_id ? projectById(task.project_id) : null;
    const overdue = isOverdue(task);
    const meta = [
      project ? project.name : null,
      task.due_at ? (overdue ? `En retard · ${fmtDayMonth(task.due_at)}` : `Échéance ${fmtDayMonth(task.due_at)}`) : null,
      task.priority === 1 ? "Priorité haute" : null,
      task.category,
    ].filter(Boolean).join(" · ");
    const box = h("button", {
      type: "button",
      class: `check${task.status === "done" ? " done" : ""}${task.priority === 1 ? " high" : ""}`,
      "aria-label": task.status === "done" ? "Marquer à faire" : "Marquer terminée",
      onclick: () => toggleTask(task),
    }, task.status === "done" ? "✓" : "");
    return h("li", { class: `row task${task.status === "done" ? " is-done" : ""}` },
      box,
      h("button", { type: "button", class: "row-main", onclick: () => openSheet("task", task.id) },
        h("span", { class: "row-title" }, task.title),
        meta ? h("span", { class: `row-meta${overdue ? " overdue" : ""}` }, meta) : null,
      ),
    );
  }

  function eventRow(event) {
    return h("li", { class: "row event" },
      h("span", { class: "time" }, event.all_day ? "Journée" : fmtTime(event.starts_at)),
      h("span", { class: "row-main static" },
        h("span", { class: "row-title" }, event.title),
        event.location || event.ends_at || event.calendar
          ? h("span", { class: "row-meta" }, [event.ends_at && !event.all_day ? `Jusqu'à ${fmtTime(event.ends_at)}` : null, event.location, event.calendar].filter(Boolean).join(" · "))
          : null,
      ),
    );
  }

  // -------------------------------------------------------------------------
  // Google : tâches (Google Tasks) et emails (Gmail), en lecture seule
  // -------------------------------------------------------------------------

  // Échéance Google Tasks (date seule, affichée à midi) : en retard, aujourd'hui, demain, ou la date.
  function dueText(due, overdue) {
    if (!due) return null;
    const day = due.slice(0, 10);
    if (overdue) return `En retard · ${fmtDayMonth(day)}`;
    if (day === todayYmd()) return "Aujourd'hui";
    if (day === offsetYmd(1)) return "Demain";
    return `Échéance ${fmtDayMonth(day)}`;
  }

  function googleTaskRow(task, { showList = false } = {}) {
    const meta = [showList ? task.list : null, dueText(task.due, task.overdue), task.notes].filter(Boolean).join(" · ");
    return h("li", { class: `row${task.subtask ? " sub" : ""}` },
      h("span", { class: `check static${task.overdue || task.today ? " high" : ""}`, "aria-hidden": "true" }),
      h("span", { class: "row-main static" },
        h("span", { class: "row-title" }, task.title),
        meta ? h("span", { class: `row-meta${task.overdue ? " overdue" : ""}` }, meta) : null,
      ),
    );
  }

  function priorityRow(item) {
    const meta = [item.project, dueText(item.due, item.overdue)].filter(Boolean).join(" · ");
    return h("li", { class: "row" },
      dot(item.overdue ? "var(--down)" : item.priority === 1 ? "var(--gold)" : "var(--muted)"),
      h("span", { class: "row-main static" },
        h("span", { class: "row-title" }, item.title),
        meta ? h("span", { class: `row-meta${item.overdue ? " overdue" : ""}` }, meta) : null,
      ),
    );
  }

  function mailRow(item) {
    return h("li", { class: "row" },
      h("span", { class: "row-main static" },
        h("span", { class: `row-title${item.important ? " important" : ""}` }, item.sender),
        h("span", { class: "row-meta mail-subject" }, item.subject),
        item.snippet ? h("span", { class: "row-meta snippet" }, item.snippet) : null,
      ),
    );
  }

  const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;

  // Emails à regarder : tri de Gemini (expéditeur et objet seulement) quand il est branché, sinon marquage de Gmail.
  function pickRow(pick) {
    return h("li", { class: "row" },
      h("span", { class: "row-main static" },
        h("span", { class: "row-title important" }, pick.sender),
        h("span", { class: "row-meta mail-subject" }, pick.subject),
        pick.reason ? h("span", { class: "row-meta pick-reason" }, pick.reason) : null,
      ),
    );
  }

  function importantBlock(space) {
    if (Array.isArray(space.aiPicks)) {
      return space.aiPicks.length
        ? [h("p", { class: "sublabel" }, "À regarder selon Gemini"), h("ul", { class: "list" }, space.aiPicks.map(pickRow))]
        : space.unread ? h("p", { class: "muted small" }, "Gemini ne voit rien d'important parmi ces non lus.") : null;
    }
    const flagged = (space.items || []).filter((item) => item.important);
    return flagged.length ? [h("p", { class: "sublabel" }, "Importants selon Gmail"), h("ul", { class: "list" }, flagged.slice(0, 3).map(mailRow))] : null;
  }

  // Derniers non lus, sans répéter ceux déjà cités comme importants.
  function latestBlock(space) {
    const key = (item) => `${item.sender}|${item.subject}`.toLowerCase();
    const shown = new Set((Array.isArray(space.aiPicks) ? space.aiPicks : space.items.filter((item) => item.important).slice(0, 3)).map(key));
    const rest = space.items.filter((item) => !shown.has(key(item))).slice(0, 3);
    if (!rest.length) return null;
    return [shown.size ? h("p", { class: "sublabel" }, "Derniers non lus") : null, h("ul", { class: "list" }, rest.map(mailRow))];
  }

  function emailsCard() {
    const emails = state.feed && state.feed.emails;
    if (!emails) return null;
    // Serveur récent : non lus reçus depuis 48 heures (emails.hours), hors promotions et réseaux sociaux.
    const period = emails.hours ? ` · ${emails.hours} h` : "";
    return card("Emails", plural(emails.unread, "non lu") + period,
      emails.spaces.map((space) =>
        h("div", { class: "space-block" },
          h("div", { class: "space-head" },
            h("span", { class: "field-label" }, space.space),
            h("span", { class: `meta${space.status === "reconnecter" ? " warn" : ""}` },
              space.status === "reconnecter" ? "À reconnecter" : space.unread === null ? "Pas encore lu" : plural(space.unread, "non lu") + (space.capped ? " et plus" : "")),
          ),
          importantBlock(space),
          space.aiError ? h("p", { class: "source warn" }, `Tri de Gemini indisponible : ${space.aiError}`) : null,
          space.items.length
            ? latestBlock(space)
            : h("p", { class: "empty small" }, space.status === "reconnecter" ? "Accès Google à renouveler dans Réglages." : emails.hours ? `Aucun email non lu depuis ${emails.hours} h.` : "Aucun email non lu à signaler."),
        )),
      h("p", { class: "source" }, `Gmail : non lus de la boîte de réception${emails.hours ? ` reçus depuis ${emails.hours} h` : ""}, hors promotions et réseaux sociaux · lecture seule : aucun email n'est envoyé, archivé ni supprimé.${emails.ai ? " Tri des importants par Gemini, à partir de l'expéditeur et de l'objet seulement." : ""}`),
    );
  }

  // -------------------------------------------------------------------------
  // Sources du serveur : météo, marchés, crypto, actualités
  // -------------------------------------------------------------------------

  function isNum(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function fmtTemp(value) {
    return isNum(value) ? `${Math.round(value)}°` : "—";
  }

  function fmtPercent(ratio) {
    return isNum(ratio) ? `${Math.round(ratio * 100)} %` : "—";
  }

  function fmtChange(value) {
    if (!isNum(value)) return "—";
    return `${value >= 0 ? "+" : "−"}${Math.abs(value).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
  }

  // Les indices s'expriment en points ; les petits prix gardent assez de décimales pour rester lisibles.
  function fmtPrice(quote) {
    if (quote.group === "indices") return `${quote.price.toLocaleString(LOCALE, { maximumFractionDigits: quote.price < 1000 ? 2 : 0 })} pts`;
    const price = quote.price;
    const digits = price >= 1000 ? 0 : price >= 1 || price <= 0 ? 2 : Math.min(10, Math.max(4, Math.ceil(-Math.log10(price)) + 3));
    try {
      return new Intl.NumberFormat(LOCALE, { style: "currency", currency: quote.currency || "EUR", minimumFractionDigits: price >= 1 ? digits : Math.min(2, digits), maximumFractionDigits: digits }).format(price);
    } catch {
      return `${price} ${quote.currency || ""}`.trim();
    }
  }

  function fmtWhen(iso) {
    if (!iso) return "";
    return ymd(new Date(iso)) === todayYmd() ? fmtTime(iso) : fmtDayMonth(iso);
  }

  // Heure d'une section, ou « non actualisé » si le serveur n'a pas pu la renouveler.
  function freshness(section, label) {
    if (!section) return "";
    const time = section.updatedAt ? fmtTime(section.updatedAt) : "";
    if (section.stale) return time ? `Non actualisé depuis ${time}` : "Non actualisé";
    return [label, time].filter(Boolean).join(" · ");
  }

  function sourceLine(section, label) {
    return h("p", { class: `source${section && section.stale ? " warn" : ""}` }, freshness(section, label));
  }

  function sparkline(values, up) {
    const series = Array.isArray(values) && values.length > 1 ? values : [0, 0];
    const min = Math.min(...series);
    const max = Math.max(...series);
    const span = max - min || 1;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 64 20");
    svg.setAttribute("width", "64");
    svg.setAttribute("height", "20");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "spark");
    const line = document.createElementNS(SVG_NS, "polyline");
    line.setAttribute("points", series.map((value, i) => `${((i / (series.length - 1)) * 64).toFixed(1)},${(19 - ((value - min) / span) * 18).toFixed(1)}`).join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", up ? "var(--up)" : "var(--down)");
    line.setAttribute("stroke-width", "1.5");
    svg.append(line);
    return svg;
  }

  function quoteRow(quote, name, detail) {
    const up = (quote.change || 0) >= 0;
    return h("li", { class: "quote" },
      h("span", { class: "quote-main" }, h("span", { class: "row-title" }, name), h("span", { class: "row-meta num" }, [fmtPrice(quote), detail].filter(Boolean).join(" · "))),
      sparkline(quote.history, up),
      h("span", { class: `quote-change num ${up ? "up" : "down"}` }, fmtChange(quote.change)),
    );
  }

  function newsRow(item, withCategory) {
    const meta = [withCategory ? item.category : null, item.source, fmtWhen(item.publishedAt)].filter(Boolean).join(" · ");
    const safe = typeof item.url === "string" && /^https?:\/\//i.test(item.url);
    const title = safe ? h("a", { class: "row-title news-link", href: item.url, target: "_blank", rel: "noopener noreferrer" }, item.title) : h("span", { class: "row-title" }, item.title);
    return h("li", { class: "row" }, h("span", { class: "row-main static" }, title, h("span", { class: "row-meta" }, meta)));
  }

  function headlines(feed, count) {
    const categories = (feed && feed.news && feed.news.categories) || [];
    const picked = [];
    for (let i = 0; picked.length < count && categories.some((c) => c.items.length > i); i++) {
      for (const category of categories) {
        if (picked.length >= count) break;
        if (category.items[i]) picked.push({ ...category.items[i], category: category.label });
      }
    }
    return picked;
  }

  function weatherCard() {
    const feed = state.feed;
    const weather = feed && feed.weather;
    if (!weather) {
      return card("Météo", null, empty(feed ? "Position inconnue : ouvrez le widget ALFRED une fois, avec la localisation autorisée pour Scriptable." : "Météo en attente du serveur."));
    }
    const details = [
      isNum(weather.apparent) ? `Ressenti ${fmtTemp(weather.apparent)}` : null,
      isNum(weather.wind) ? `Vent ${weather.wind} km/h` : null,
      weather.sunrise ? `Lever ${fmtTime(weather.sunrise)}` : null,
      weather.sunset ? `Coucher ${fmtTime(weather.sunset)}` : null,
    ].filter(Boolean).join(" · ");
    return card(`Météo · ${weather.location}`, weather.stale ? "Non actualisé" : `Pluie ${fmtPercent(weather.rainChance)}`,
      h("div", { class: "weather-now" },
        h("span", { class: "weather-temp" }, fmtTemp(weather.temperature)),
        h("span", null, h("span", { class: "row-title" }, weather.condition), h("span", { class: "row-meta" }, `${fmtTemp(weather.low)} / ${fmtTemp(weather.high)}`)),
      ),
      (weather.hours || []).length
        ? h("div", { class: "hours" }, weather.hours.map((hour) => h("div", { class: "hour" },
            h("span", { class: "muted" }, `${new Date(hour.time).getHours()} h`),
            h("span", { class: "num" }, fmtTemp(hour.temperature)),
            h("span", { class: "muted small" }, fmtPercent(hour.rainChance)),
          )))
        : null,
      weather.summary ? h("p", null, weather.summary) : null,
      details ? h("p", { class: "row-meta" }, details) : null,
      sourceLine(weather, `Source : ${weather.source}`),
    );
  }

  // Tendance du jour calculée par le serveur (indices pour les marchés, toutes les cryptos suivies).
  function trendLine(trend, what) {
    if (!trend) return null;
    const arrow = trend.direction === "up" ? "↗" : trend.direction === "down" ? "↘" : "→";
    return h("p", { class: `trend ${trend.direction}` }, `${arrow} ${trend.label.charAt(0).toUpperCase()}${trend.label.slice(1)}`,
      h("span", { class: "row-meta" }, ` · ${trend.up} en hausse, ${trend.down} en baisse sur ${trend.total} ${what}`));
  }

  function marketsCard() {
    const feed = state.feed;
    if (!feed) return null;
    const markets = feed.markets;
    if (!markets) return card("Marchés", null, empty("Cours indisponibles pour le moment."));
    const general = feed.summary && feed.summary.general;
    const groups = (markets.groups || [{ id: null, label: null }])
      .map((group) => ({ ...group, items: markets.items.filter((q) => group.id === null || q.group === group.id) }))
      .filter((group) => group.items.length);
    return card("Marchés", freshness(markets, "Différé"),
      trendLine(general && general.markets, "indices"),
      groups.map((group) => [
        group.label && groups.length > 1 ? h("p", { class: "sublabel" }, group.label) : null,
        h("ul", { class: "list quotes" }, group.items.map((q) => quoteRow(q, q.name))),
      ]),
      (markets.failed || []).length ? h("p", { class: "source warn" }, `Indisponible pour l'instant : ${markets.failed.join(", ")}`) : null,
      sourceLine(markets, `Source : ${markets.source} · cours différés`),
    );
  }

  function cryptoCard() {
    const feed = state.feed;
    if (!feed) return null;
    const crypto = feed.crypto;
    if (!crypto) return card("Crypto", null, empty("Cours indisponibles pour le moment."));
    const general = feed.summary && feed.summary.general;
    return card("Crypto", freshness(crypto, "24 h"),
      trendLine(general && general.crypto, "cryptos"),
      h("ul", { class: "list quotes" }, crypto.items.map((c) => quoteRow(c, c.symbol, c.name))),
      sourceLine(crypto, `Source : ${crypto.source} · variation sur 24 h`),
    );
  }

  function newsSummaryCard() {
    const feed = state.feed;
    if (!feed || !feed.news) return null;
    return card("Actualités", freshness(feed.news, ""),
      h("ul", { class: "list" }, headlines(feed, 4).map((item) => newsRow(item, true))),
      h("a", { class: "more", href: "#actualites" }, "Toutes les actualités"),
    );
  }

  // État d'une source Google d'après le flux : comptes reliés, dernière lecture, ou ce qui manque.
  function googleStatus(kind) {
    const feed = state.feed;
    if (!feed) return state.feedError || "En attente du serveur";
    const accounts = ((feed.google && feed.google.accounts) || []).filter((account) => account[kind]);
    if (!accounts.length) return "Pas encore connecté";
    if (accounts.some((account) => account.status === "reconnecter")) return "Compte à reconnecter (Réglages)";
    const synced = accounts.map((account) => account.syncedAt).filter(Boolean).sort()[0];
    if (!synced || accounts.some((account) => !account.syncedAt)) return accounts.map((account) => account.error).find(Boolean) || "Première lecture en cours";
    return `${plural(accounts.length, "compte")} · ${fmtWhen(synced)}`;
  }

  function sourcesCard() {
    const feed = state.feed;
    const status = (section, label, missing) => {
      if (!feed) return state.feedError || "En attente du serveur";
      if (!section) return missing;
      return freshness(section, label);
    };
    const rows = [
      ["Météo", status(feed && feed.weather, "Open-Meteo", "Position inconnue")],
      ["Marchés", status(feed && feed.markets, "Yahoo Finance", "Indisponible")],
      ["Crypto", status(feed && feed.crypto, "CoinGecko", "Indisponible")],
      ["Actualités", status(feed && feed.news, "Flux RSS", "Indisponible")],
      ["Calendrier de l'iPhone", state.data.calendarSyncedAt ? `Synchronisé à ${fmtTime(state.data.calendarSyncedAt)}` : "Pas encore synchronisé"],
      ["Google Tasks", googleStatus("tasks")],
      ["Gmail", googleStatus("gmail")],
    ];
    return card("Sources", null,
      h("ul", { class: "sources" }, rows.map(([name, value]) => h("li", null, h("span", null, name), h("span", { class: /^Non actualisé|Indisponible|réponse|reconnecter|pas encore configurée|refusé/i.test(value) ? "warn" : "muted" }, value)))),
      state.feedError && feed ? h("p", { class: "source warn" }, `Dernière actualisation impossible : ${state.feedError}`) : null,
    );
  }

  function viewToday() {
    const today = todayYmd();
    const due = state.data.memory.filter((item) => item.status === "inbox" && item.review_on && item.review_on <= today);
    const open = state.data.tasks.filter((task) => task.status !== "done").sort(sortTasks);
    const overdue = open.filter(isOverdue).length;
    const upcoming = state.data.events.filter(notFinished).slice(0, 4);
    // Priorités : Google Tasks dès qu'un compte y donne accès, sinon les anciennes tâches d'ALFRED.
    const google = state.feed && state.feed.priorities && state.feed.priorities.source === "Google Tasks" ? state.feed.priorities : null;
    return h("main", null,
      header(fmtLongDate(new Date())),
      card(null, null, quickCapture({ compact: true })),
      weatherCard(),
      card("À revoir aujourd'hui", due.length ? `${due.length}` : null,
        due.length ? h("ul", { class: "list" }, due.map((item) => memoryRow(item))) : empty("Rien à revoir aujourd'hui."),
      ),
      google
        ? card("Priorités", google.total ? `${google.total} ouverte${google.total > 1 ? "s" : ""}${google.overdue ? ` · ${google.overdue} en retard` : ""}` : null,
            google.items.length ? h("ul", { class: "list" }, google.items.slice(0, 4).map(priorityRow)) : empty("Aucune tâche ouverte dans Google Tasks."),
            h("a", { class: "more", href: "#taches" }, "Toutes les tâches"),
          )
        : card("Priorités", open.length ? `${open.length} en cours${overdue ? ` · ${overdue} en retard` : ""}` : null,
            open.length ? h("ul", { class: "list" }, open.slice(0, 3).map(taskRow)) : empty("Aucune tâche en cours. Reliez Google Tasks dans Réglages."),
            open.length > 3 ? h("a", { class: "more", href: "#taches" }, "Toutes les tâches") : null,
          ),
      emailsCard(),
      card("Prochains rendez-vous", null,
        upcoming.length ? h("ul", { class: "list" }, upcoming.map((event) => {
          const row = eventRow(event);
          const dayYmd = ymd(new Date(event.starts_at));
          if (dayYmd !== today) row.querySelector(".time").textContent = `${dayLabel(dayYmd).split(" ")[0]} ${fmtTime(event.starts_at)}`;
          return row;
        })) : empty(state.data.calendarSyncedAt ? "Aucun rendez-vous à venir." : "Agenda pas encore synchronisé par le widget."),
      ),
      marketsCard(),
      cryptoCard(),
      newsSummaryCard(),
      sourcesCard(),
    );
  }

  // -------------------------------------------------------------------------
  // Alfred : discussion
  // -------------------------------------------------------------------------

  const CHAT_SUGGESTIONS = [
    ["Qu'ai-je au programme aujourd'hui ?", true],
    ["Quels mails dois-je regarder ?", true],
    ["Rappelle-moi demain à 9h de ", false],
    ["Note une idée : ", false],
  ];

  function fmtReminder(iso) {
    const date = new Date(iso);
    const day = ymd(date);
    const label = day === todayYmd() ? "aujourd'hui" : day === offsetYmd(1) ? "demain" : date.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" });
    return `${label} à ${fmtTime(iso)}`;
  }

  // Les réponses sont affichées comme du texte : les marques de mise en forme de Gemini sont retirées.
  function cleanReply(text) {
    return String(text)
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/^\s*[*-]\s+/gm, "• ")
      .trim();
  }

  const shorten = (text, max) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));

  function actionChip(action) {
    const label = shorten(action.label || "", 48);
    const text = action.type === "rappel" && action.when
      ? `Rappel ${fmtReminder(action.when)} · ${label}`
      : action.type === "fait" ? `Archivée · ${label}` : `Note ajoutée · ${label}`;
    return h("a", {
      class: "chip action",
      href: "#memoire",
      onclick: () => { state.ui.memoryFilter = action.type === "fait" ? "archived" : "inbox"; },
    }, text);
  }

  function chatBubble(message) {
    const mine = message.role === "user";
    const actions = !mine && Array.isArray(message.actions) ? message.actions.filter((action) => action && ["note", "rappel", "fait"].includes(action.type)) : [];
    const sources = !mine && Array.isArray(message.sources)
      ? message.sources.filter((source) => source && typeof source.url === "string" && /^https:\/\//.test(source.url)).slice(0, 5)
      : [];
    return h("li", { class: `bubble-row ${mine ? "mine" : "alfred"}` },
      h("div", { class: "bubble" }, mine ? message.content : cleanReply(message.content)),
      actions.length ? h("div", { class: "chat-actions" }, actions.map(actionChip)) : null,
      sources.length
        ? h("p", { class: "chat-sources" }, "Sources : ", sources.map((source) =>
            h("a", { href: source.url, target: "_blank", rel: "noopener noreferrer" }, shorten(source.title || new URL(source.url).hostname, 40))))
        : null,
      h("span", { class: "bubble-time" }, fmtWhen(message.created_at)),
    );
  }

  function chatComposer() {
    const offline = state.offline || !navigator.onLine;
    const busy = state.chat.sending;
    const input = h("textarea", {
      rows: 1,
      maxlength: CHAT_MAX,
      value: state.ui.chatDraft,
      placeholder: offline ? "Hors ligne" : "Écrivez à Alfred…",
      "aria-label": "Message pour Alfred",
      enterkeyhint: "send",
      "data-focus-key": "chat",
      disabled: offline,
      oninput: () => {
        state.ui.chatDraft = input.value;
        grow();
      },
      onkeydown: (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      },
    });
    const grow = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    };
    requestAnimationFrame(grow);
    const submit = () => {
      if (busy || offline) return;
      sendToAlfred(input.value);
    };
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const mic = Recognition && !offline
      ? h("button", {
          type: "button",
          class: "icon-btn",
          "aria-label": "Dicter",
          onclick: () => {
            const recognition = new Recognition();
            recognition.lang = "fr-FR";
            recognition.interimResults = false;
            recognition.onresult = (event) => {
              const transcript = Array.from(event.results).map((result) => result[0].transcript).join(" ");
              input.value = `${input.value ? `${input.value} ` : ""}${transcript}`.trim();
              input.dispatchEvent(new Event("input"));
            };
            recognition.onerror = () => toast("Dictée indisponible : utilisez le micro du clavier.", "error");
            recognition.start();
            toast("Parlez…");
          },
        }, icon("mic", 20))
      : null;
    return h("form", { class: "composer", onsubmit: (event) => { event.preventDefault(); submit(); } },
      input,
      mic,
      // Le bouton ne prend pas le focus : la zone de saisie (et le clavier de l'iPhone) restent ouverts.
      h("button", { type: "submit", class: "send-btn", "aria-label": "Envoyer", disabled: busy || offline, onmousedown: (event) => event.preventDefault() }, icon("send", 20)),
    );
  }

  function viewAlfred() {
    const chat = state.chat;
    const name = (state.data.profile && state.data.profile.display_name) || "Monsieur";
    const messages = chat.messages;
    const offline = state.offline || !navigator.onLine;
    const welcome = h("li", { class: "bubble-row alfred" },
      h("div", { class: "bubble" },
        `Bonjour ${name}. Je peux noter une idée ou un pense-bête, programmer un rappel (une notification arrive à l'heure dite), `
        + "répondre sur votre journée à partir d'ALFRED (agenda, tâches, mails, météo, marchés, actualités) ou chercher sur internet. "
        + "Tout ce que je note reste dans ALFRED."),
    );
    return h("main", { class: "chat-view" },
      header("Alfred", "Votre majordome, propulsé par Gemini"),
      !chat.loaded && chat.loading && !messages.length ? empty("Chargement de la conversation…") : null,
      h("ol", { class: "chat", "aria-live": "polite" },
        messages.length ? messages.map(chatBubble) : welcome,
        chat.sending ? h("li", { class: "bubble-row alfred" }, h("div", { class: "bubble thinking" }, h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), "Alfred réfléchit…")) : null,
      ),
      !messages.length && !chat.sending
        ? h("div", { class: "chips suggestions" }, CHAT_SUGGESTIONS.map(([text, direct]) =>
            h("button", {
              type: "button",
              class: "chip",
              disabled: offline,
              onclick: () => {
                if (direct) {
                  sendToAlfred(text);
                  return;
                }
                state.ui.chatDraft = text;
                render();
                const input = document.querySelector("[data-focus-key=chat]");
                if (input) {
                  input.focus();
                  input.setSelectionRange(text.length, text.length);
                }
              },
            }, direct ? text : `${text.trim()} …`)))
        : null,
      chat.error ? h("p", { class: "notice chat-error", role: "alert" }, chat.error) : null,
      offline ? h("p", { class: "source center" }, "Hors ligne : Alfred répondra au retour du réseau.") : null,
      chatComposer(),
      h("p", { class: "source chat-note" }, "Les questions passent par Gemini (offre gratuite de Google). Pour les mails, Alfred ne voit que l'expéditeur et l'objet."),
      messages.length && !chat.sending
        ? h("div", { class: "form-actions start" }, confirmButton("Effacer la conversation", "Confirmer l'effacement", clearChat))
        : null,
    );
  }

  function viewMemory() {
    const filter = state.ui.memoryFilter;
    const items = state.data.memory.filter((item) => {
      if (filter === "archived") return item.status === "archived";
      if (filter === "review") return item.status === "inbox" && item.review_on;
      return item.status === "inbox";
    });
    if (filter === "review") items.sort((a, b) => a.review_on.localeCompare(b.review_on));
    return h("main", null,
      header("Mémoire", "Vos notes, gardées dans ALFRED. Les tâches vivent dans Google Tasks."),
      card(null, null, quickCapture()),
      segmented([["inbox", "Boîte"], ["review", "À revoir"], ["archived", "Archives"]], filter, (value) => {
        state.ui.memoryFilter = value;
        render();
      }),
      card(null, null, items.length ? h("ul", { class: "list" }, items.map((item) => memoryRow(item))) : empty(filter === "archived" ? "Aucune note archivée." : "Aucune note pour l'instant.")),
    );
  }

  function taskForm(task, onDone) {
    const title = h("input", { type: "text", required: true, maxlength: 500, value: task ? task.title : "", placeholder: "Intitulé de la tâche", "aria-label": "Intitulé" });
    const project = h("select", { "aria-label": "Projet" }, projectOptions(task ? task.project_id : null));
    let priority = task ? task.priority : 2;
    const priorityControl = segmented([[1, "Haute"], [2, "Normale"], [3, "Basse"]], priority, () => {});
    priorityControl.querySelectorAll("button").forEach((button, i) => {
      button.addEventListener("click", () => {
        priority = i + 1;
        priorityControl.querySelectorAll("button").forEach((other, j) => {
          other.classList.toggle("on", j === i);
          other.setAttribute("aria-selected", j === i ? "true" : "false");
        });
      });
    });
    const due = h("input", { type: "date", value: task && task.due_at ? ymd(new Date(task.due_at)) : "", "aria-label": "Échéance" });
    const category = h("input", { type: "text", maxlength: 60, value: task && task.category ? task.category : "", placeholder: "Facultative", "aria-label": "Catégorie" });
    const form = h("form", {
      class: "form",
      onsubmit: async (event) => {
        event.preventDefault();
        const values = {
          title: title.value.trim(),
          project_id: project.value ? Number(project.value) : null,
          priority,
          due_at: due.value ? localIso(due.value, "18:00") : null,
          category: category.value.trim() || null,
        };
        if (!values.title) return;
        await saveTask(values, task ? task.id : null);
        if (onDone) onDone();
        else form.reset();
      },
    },
      field("Tâche", title),
      field("Projet", project),
      field("Priorité", priorityControl),
      h("div", { class: "grid2" }, field("Échéance", due), field("Catégorie", category)),
      h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn primary" }, task ? "Enregistrer" : "Ajouter la tâche")),
    );
    return form;
  }

  // Tâches : Google Tasks en lecture seule, par espace puis par liste, dans l'ordre choisi dans Google Tasks.
  function viewTasks() {
    const tasks = state.feed && state.feed.tasks;
    const spaces = tasks ? tasks.spaces : [];
    const filter = spaces.some((space) => space.space === state.ui.taskSpace) ? state.ui.taskSpace : "all";
    const shown = filter === "all" ? spaces : spaces.filter((space) => space.space === filter);
    const legacy = state.data.tasks.filter((task) => task.status !== "done").sort(sortTasks);

    const spaceCards = (space) => {
      const lists = [];
      for (const task of space.items) {
        let group = lists.find((entry) => entry.name === task.list);
        if (!group) lists.push((group = { name: task.list, items: [] }));
        group.items.push(task);
      }
      const warn = space.status === "reconnecter"
        ? h("p", { class: "source warn" }, "Accès Google à renouveler : Réglages › Comptes Google.")
        : space.error ? h("p", { class: "source warn" }, space.error) : null;
      const synced = space.syncedAt ? h("p", { class: "source" }, `Google Tasks · ${space.stale ? "non actualisé, " : ""}lu ${fmtWhen(space.syncedAt) === fmtTime(space.syncedAt) ? `à ${fmtTime(space.syncedAt)}` : `le ${fmtWhen(space.syncedAt)}`}`) : null;
      if (!lists.length) return [card(space.space, "0", empty("Aucune tâche ouverte."), warn, synced)];
      return lists.map((list, i) =>
        card(lists.length > 1 || (list.name !== "Mes tâches" && list.name !== "My Tasks") ? `${space.space} · ${list.name}` : space.space, String(list.items.length),
          h("ul", { class: "list" }, list.items.map((task) => googleTaskRow(task))),
          i === lists.length - 1 ? [warn, synced] : null,
        ));
    };

    return h("main", null,
      header("Tâches", tasks ? `Google Tasks · ${plural(tasks.open, "ouverte")}${tasks.overdue ? ` · ${tasks.overdue} en retard` : ""}` : "Google Tasks, en lecture seule"),
      spaces.length > 1
        ? h("div", { class: "chips scroll" }, [["all", "Tous"], ...spaces.map((space) => [space.space, space.space])].map(([key, label]) =>
            h("button", { type: "button", class: `chip${key === filter ? " on" : ""}`, onclick: () => { state.ui.taskSpace = key; render(); } }, label)))
        : null,
      tasks
        ? shown.flatMap(spaceCards)
        : card(null, null,
            empty(state.feed ? "Google Tasks n'est pas encore relié." : state.feedError || "En attente du serveur."),
            h("a", { class: "more", href: "#reglages" }, "Relier un compte Google"),
          ),
      legacy.length
        ? card("Tâches saisies dans ALFRED", String(legacy.length),
            h("ul", { class: "list" }, legacy.map(taskRow)),
            h("p", { class: "source" }, "Saisies avec une version précédente. Les nouvelles tâches se créent dans Google Tasks."),
          )
        : null,
      h("p", { class: "source center" }, "Lecture seule : pour ajouter ou cocher une tâche, utilisez Google Tasks. Les notes restent dans Mémoire."),
    );
  }

  function viewAgenda() {
    const groups = new Map();
    for (const event of state.data.events.filter(notFinished)) {
      const key = ymd(new Date(event.starts_at));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    const synced = state.data.calendarSyncedAt;
    return h("main", null,
      header("Agenda", "Calendrier de l'iPhone, synchronisé par le widget"),
      groups.size
        ? Array.from(groups.entries()).map(([day, events]) => card(dayLabel(day), String(events.length), h("ul", { class: "list" }, events.map(eventRow))))
        : card(null, null, empty(synced
            ? "Aucun rendez-vous dans les 7 prochains jours."
            : "Agenda pas encore synchronisé : ouvrez le widget ALFRED une fois, avec l'accès au calendrier autorisé pour Scriptable.")),
      h("p", { class: "source center" }, synced ? `Synchronisé ${fmtWhen(synced) === fmtTime(synced) ? `à ${fmtTime(synced)}` : `le ${fmtWhen(synced)}`} · pour ajouter un rendez-vous, utilisez l'app Calendrier de l'iPhone.` : "Pour ajouter un rendez-vous, utilisez l'app Calendrier de l'iPhone."),
    );
  }

  function viewMore() {
    const entries = [
      ["projets", "Projets", `${state.data.projects.filter((p) => !p.archived).length} actifs`],
      ["marches", "Marchés", "Indices, matières premières, actions, crypto"],
      ["actualites", "Actualités", "Immobilier, économie, monde, France"],
      ["reglages", "Réglages", "Comptes Google, widget, export, compte"],
    ];
    return h("main", null,
      header("Plus"),
      card(null, null, h("ul", { class: "list nav-list" }, entries.map(([route, label, meta]) =>
        h("li", null, h("a", { class: "row-link", href: `#${route}` }, h("span", null, h("span", { class: "row-title" }, label), h("span", { class: "row-meta" }, meta)), icon("chevron", 18)))))),
    );
  }

  function viewProjects() {
    const name = h("input", { type: "text", required: true, maxlength: 120, placeholder: "Nom du projet", "aria-label": "Nom du projet" });
    let color = PROJECT_COLORS[state.data.projects.length % PROJECT_COLORS.length];
    const swatches = h("div", { class: "swatches" }, PROJECT_COLORS.map((value) => {
      const swatch = h("button", { type: "button", class: `swatch${value === color ? " on" : ""}`, "aria-label": `Couleur ${value}` });
      swatch.style.background = value;
      swatch.addEventListener("click", () => {
        color = value;
        swatches.querySelectorAll(".swatch").forEach((other) => other.classList.toggle("on", other === swatch));
      });
      return swatch;
    }));
    const form = h("form", {
      class: "form",
      onsubmit: async (event) => {
        event.preventDefault();
        const value = name.value.trim();
        if (!value) return;
        if (state.data.projects.some((p) => p.name.toLowerCase() === value.toLowerCase())) {
          toast("Ce projet existe déjà.", "error");
          return;
        }
        await addProject(value, color);
      },
    }, field("Nouveau projet", name), field("Couleur", swatches), h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn primary" }, "Créer")));

    const rows = state.data.projects.map((project) => {
      const open = state.data.tasks.filter((task) => task.project_id === project.id && task.status !== "done").length;
      return h("li", { class: `row${project.archived ? " is-done" : ""}` },
        dot(project.color),
        h("span", { class: "row-main static" }, h("span", { class: "row-title" }, project.name), h("span", { class: "row-meta" }, project.archived ? "Archivé" : `${open} tâche${open > 1 ? "s" : ""} en cours`)),
        h("button", { type: "button", class: "btn ghost small", onclick: () => updateProject(project.id, { archived: !project.archived }, project.archived ? "Projet réactivé" : "Projet archivé") }, project.archived ? "Réactiver" : "Archiver"),
      );
    });

    return h("main", null,
      header("Projets"),
      h("p", { class: "back" }, h("a", { href: "#plus" }, "‹ Plus")),
      card(null, null, h("ul", { class: "list" }, rows)),
      h("details", { class: "card add" }, h("summary", null, icon("plus", 18), "Nouveau projet"), form),
    );
  }

  function viewMarkets() {
    const feed = state.feed;
    const markets = feed && feed.markets;
    const crypto = feed && feed.crypto;
    const groups = markets ? (markets.groups || []).map((group) => ({ ...group, items: markets.items.filter((q) => q.group === group.id) })).filter((g) => g.items.length) : [];
    return h("main", null,
      header("Marchés"),
      h("p", { class: "back" }, h("a", { href: "#plus" }, "‹ Plus")),
      markets
        ? groups.map((group, i) => card(group.label, i === 0 ? freshness(markets, "Différé") : null,
            h("ul", { class: "list quotes" }, group.items.map((q) => quoteRow(q, q.name, q.marketTime ? fmtWhen(q.marketTime) : null))),
            i === groups.length - 1
              ? [
                  (markets.failed || []).length ? h("p", { class: "source warn" }, `Indisponible pour l'instant : ${markets.failed.join(", ")}`) : null,
                  sourceLine(markets, `Source : ${markets.source} · cours différés`),
                ]
              : null,
          ))
        : card(null, null, empty(feed ? "Cours indisponibles pour le moment." : state.feedError || "En attente du serveur.")),
      crypto
        ? card("Crypto", freshness(crypto, "24 h"),
            h("ul", { class: "list quotes" }, crypto.items.map((c) => quoteRow(c, c.symbol, c.name))),
            sourceLine(crypto, `Source : ${crypto.source} · variation sur 24 h`),
          )
        : null,
    );
  }

  function viewNews() {
    const feed = state.feed;
    const news = feed && feed.news;
    return h("main", null,
      header("Actualités"),
      h("p", { class: "back" }, h("a", { href: "#plus" }, "‹ Plus")),
      news
        ? news.categories.map((category, i) => card(category.label, i === 0 ? freshness(news, "") : `${category.items.length}`,
            h("ul", { class: "list" }, category.items.map((item) => newsRow(item, false))),
          ))
        : card(null, null, empty(feed ? "Actualités indisponibles pour le moment." : state.feedError || "En attente du serveur.")),
      news ? h("p", { class: "source center" }, "Toucher un titre ouvre l'article sur le site de sa source.") : null,
    );
  }

  function googleAccountRow(account) {
    const scopes = account.scopes || [];
    const access = [scopes.includes(SCOPE_GMAIL) ? "Gmail" : null, scopes.includes(SCOPE_TASKS) ? "Tasks" : null].filter(Boolean).join(" + ") || "aucun accès";
    const status = account.status === "reconnecter"
      ? "à reconnecter"
      : account.last_error
        ? account.last_error
        : account.synced_at ? `lu ${fmtWhen(account.synced_at) === fmtTime(account.synced_at) ? `à ${fmtTime(account.synced_at)}` : `le ${fmtWhen(account.synced_at)}`}` : "première lecture en attente";
    const problem = account.status === "reconnecter" || Boolean(account.last_error);
    return h("li", { class: "row" },
      h("span", { class: "row-main static" },
        h("span", { class: "row-title" }, account.email),
        h("span", { class: "row-meta" }, `${account.space} · ${access}`),
        h("span", { class: `row-meta${problem ? " overdue" : ""}` }, status),
      ),
      h("span", { class: "row-actions" },
        account.status === "reconnecter" ? h("button", { type: "button", class: "btn ghost small", disabled: state.ui.googleBusy, onclick: () => startGoogle(account.space) }, "Reconnecter") : null,
        confirmButton("Retirer", "Confirmer", () => disconnectGoogle(account)),
      ),
    );
  }

  function googleCard() {
    const accounts = state.data.googleAccounts || [];
    const other = h("input", { type: "text", maxlength: 40, placeholder: "Autre espace, par exemple ATF", "aria-label": "Autre espace" });
    return card("Comptes Google", accounts.length ? String(accounts.length) : null,
      h("p", { class: "muted small" }, "ALFRED lit vos emails non lus (Gmail) et vos tâches (Google Tasks), en lecture seule : rien n'est envoyé, modifié, archivé ni supprimé. Chaque compte est rangé dans un espace."),
      accounts.length ? h("ul", { class: "list" }, accounts.map(googleAccountRow)) : null,
      h("div", { class: "field connect" },
        h("span", { class: "field-label" }, "Relier un compte dans l'espace"),
        h("div", { class: "chips" }, KNOWN_SPACES.map((space) =>
          h("button", { type: "button", class: "chip", disabled: state.ui.googleBusy, onclick: () => startGoogle(space) }, space))),
        h("form", {
          class: "inline-form",
          onsubmit: (event) => {
            event.preventDefault();
            const space = other.value.replace(/\s+/g, " ").trim();
            if (space) startGoogle(space);
          },
        }, other, h("button", { type: "submit", class: "btn ghost small", disabled: state.ui.googleBusy }, "Relier")),
      ),
      h("p", { class: "hint" }, "Choisissez l'espace, puis l'adresse Google à relier. Google signale que l'application n'est pas validée : c'est normal pour votre application privée, touchez « Continuer »."),
    );
  }

  function pushCard() {
    if (!state.ui.pushChecked) checkPush();
    const subscriptions = state.data.pushSubscriptions || [];
    const here = state.ui.pushEndpoint && subscriptions.some((item) => item.endpoint === state.ui.pushEndpoint);
    const others = subscriptions.filter((item) => item.endpoint !== state.ui.pushEndpoint).length;
    let body;
    if (!pushSupported()) {
      body = h("p", { class: "muted small" }, "Ouvrez ALFRED depuis son icône sur l'écran d'accueil pour activer la notification (iPhone sous iOS 16.4 ou plus).");
    } else if (Notification.permission === "denied") {
      body = h("p", { class: "muted small" }, "Notifications refusées pour ALFRED : réactivez-les dans les Réglages de l'iPhone › Notifications › ALFRED.");
    } else if (here) {
      body = [
        h("p", null, "Activée sur cet appareil."),
        h("div", { class: "form-actions" },
          h("button", { type: "button", class: "btn ghost small", onclick: testPush }, "Envoyer un essai"),
          h("button", { type: "button", class: "btn ghost small", onclick: disablePush }, "Désactiver"),
        ),
      ];
    } else {
      body = [
        h("p", { class: "muted small" }, "Recevez chaque matin vers 07h00 le début de votre briefing : météo et agenda du jour. Le briefing complet est dans le widget."),
        h("div", { class: "form-actions" },
          h("button", { type: "button", class: "btn primary small", disabled: state.ui.pushBusy, onclick: enablePush }, state.ui.pushBusy ? "Activation…" : "Activer la notification"),
        ),
      ];
    }
    return card("Notification du matin", null,
      body,
      others ? h("p", { class: "source" }, `Également activée sur ${others} autre${others > 1 ? "s" : ""} appareil${others > 1 ? "s" : ""}.`) : null,
    );
  }

  function viewSettings() {
    const user = state.session && state.session.user;
    const tokens = state.data.tokens;
    return h("main", null,
      header("Réglages"),
      h("p", { class: "back" }, h("a", { href: "#plus" }, "‹ Plus")),
      card("Compte", null,
        h("p", null, user ? user.email : ""),
        h("p", { class: "muted small" }, `Fuseau : ${(state.data.profile && state.data.profile.timezone) || "Europe/Paris"}`),
        h("form", { class: "name-form", onsubmit: saveDisplayName },
          field("Formule d'appel du briefing",
            h("input", { name: "display_name", type: "text", maxlength: "60", autocomplete: "off", placeholder: "Monsieur SEMIN", value: (state.data.profile && state.data.profile.display_name) || "" }),
            "Le widget commence par « Bonjour » suivi de cette formule."),
          h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn ghost small", disabled: state.ui.profileBusy }, state.ui.profileBusy ? "Enregistrement…" : "Enregistrer")),
        ),
        h("div", { class: "form-actions" },
          h("button", { type: "button", class: "btn ghost", onclick: () => openSheet("password") }, "Changer le mot de passe"),
          h("button", { type: "button", class: "btn ghost", onclick: signOut }, "Se déconnecter"),
        ),
      ),
      googleCard(),
      pushCard(),
      card("Données envoyées par le widget", null,
        h("p", { class: "muted small" }, "Le widget envoie sa position arrondie à environ 1 km (pour la météo) et les 7 prochains jours du calendrier de l'iPhone. Chaque envoi remplace le précédent, sans historique."),
        h("p", null, state.data.location ? `Position : ${state.data.location.place || "lieu sans nom"} · ${fmtWhen(state.data.location.updated_at)}` : "Position : aucune"),
        h("p", null, state.data.calendarSyncedAt ? `Agenda : ${state.data.events.length} rendez-vous · ${fmtWhen(state.data.calendarSyncedAt)}` : "Agenda : aucun"),
        state.data.location || state.data.calendarSyncedAt
          ? h("div", { class: "form-actions" }, confirmButton("Effacer ces données", "Confirmer l'effacement", clearDeviceData))
          : null,
      ),
      card("Jeton du widget", null,
        h("p", { class: "muted small" }, "Le widget Scriptable lit vos données avec ce jeton. Créez-en un nouveau si vous changez de téléphone, puis révoquez l'ancien."),
        state.ui.newToken
          ? h("div", { class: "token-box" },
              h("p", { class: "small" }, "Nouveau jeton, affiché une seule fois :"),
              h("code", null, state.ui.newToken),
              h("div", { class: "form-actions" },
                h("button", { type: "button", class: "btn primary small", onclick: async () => { try { await navigator.clipboard.writeText(state.ui.newToken); toast("Jeton copié"); } catch { toast("Copie impossible : sélectionnez le texte.", "error"); } } }, "Copier"),
                h("button", { type: "button", class: "btn ghost small", onclick: () => { state.ui.newToken = null; render(); } }, "J'ai noté le jeton"),
              ),
            )
          : null,
        h("ul", { class: "list" }, tokens.map((token) =>
          h("li", { class: `row${token.revoked_at ? " is-done" : ""}` },
            h("span", { class: "row-main static" },
              h("span", { class: "row-title" }, token.label),
              h("span", { class: "row-meta" }, [
                `Créé le ${fmtDayMonth(token.created_at)}`,
                token.last_used_at ? `utilisé le ${fmtDayMonth(token.last_used_at)} à ${fmtTime(token.last_used_at)}` : "jamais utilisé",
                token.revoked_at ? "révoqué" : null,
              ].filter(Boolean).join(" · ")),
            ),
            token.revoked_at ? null : confirmButton("Révoquer", "Confirmer", () => revokeToken(token.id)),
          ))),
        h("div", { class: "form-actions" }, h("button", { type: "button", class: "btn ghost", onclick: createWidgetToken }, "Créer un nouveau jeton")),
      ),
      card("Vos données", null,
        h("p", { class: "muted small" }, "Export complet au format JSON : profil, projets, tâches, mémoire, agenda, briefings."),
        h("div", { class: "form-actions" }, h("button", { type: "button", class: "btn ghost", onclick: exportData }, "Exporter mes données")),
      ),
      h("p", { class: "version" }, `ALFRED web ${VERSION}`),
    );
  }

  // -------------------------------------------------------------------------
  // Fiches de modification (note, tâche)
  // -------------------------------------------------------------------------

  function openSheet(type, id) {
    state.ui.sheet = { type, id };
    render();
  }

  function closeSheet() {
    state.ui.sheet = null;
    render();
  }

  function sheet() {
    const current = state.ui.sheet;
    if (!current) return null;
    let body = null;
    let title = "";
    if (current.type === "memory") {
      const item = state.data.memory.find((m) => m.id === current.id);
      if (!item) return null;
      title = "Note";
      const content = h("textarea", { rows: 5, maxlength: 5000, value: item.content, "aria-label": "Texte" });
      const category = h("select", { "aria-label": "Catégorie" }, categoryOptions(item.category));
      const review = h("input", { type: "date", value: item.review_on || "", "aria-label": "Date de consultation" });
      const localInput = (iso) => {
        const date = new Date(iso);
        return `${ymd(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
      };
      const remind = h("input", { type: "datetime-local", value: item.remind_at ? localInput(item.remind_at) : "", "aria-label": "Rappel" });
      body = h("form", {
        class: "form",
        onsubmit: async (event) => {
          event.preventDefault();
          const text = content.value.trim();
          if (!text) return;
          const patch = { content: text, category: category.value || null, review_on: review.value || null };
          // Rappel modifié ou retiré : il repartira à la nouvelle heure (une seule notification).
          const remindAt = remind.value ? localIso(remind.value.slice(0, 10), remind.value.slice(11, 16)) : null;
          const before = item.remind_at ? localIso(localInput(item.remind_at).slice(0, 10), localInput(item.remind_at).slice(11, 16)) : null;
          if (remindAt !== before) {
            patch.remind_at = remindAt;
            patch.reminded_at = null;
            if (remindAt && !patch.review_on) patch.review_on = remind.value.slice(0, 10);
          }
          await updateMemory(item.id, patch, "Note enregistrée");
          closeSheet();
        },
      },
        field("Texte", content),
        h("div", { class: "grid2" }, field("Catégorie", category), field("À revoir le", review)),
        field("Rappel", remind, item.reminded_at && item.remind_at
          ? `Notification envoyée ${fmtReminder(item.remind_at)}. Changez l'heure pour un nouveau rappel.`
          : "Une notification arrive sur l'iPhone à cette heure. Laissez vide pour aucun rappel."),
        h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn primary" }, "Enregistrer")),
        h("div", { class: "sheet-actions" },
          item.status === "converted" ? h("p", { class: "muted small" }, "Transformée en tâche avec une version précédente.") : null,
          item.status === "archived"
            ? h("button", { type: "button", class: "btn ghost", onclick: async () => { await updateMemory(item.id, { status: "inbox" }, "Note restaurée"); closeSheet(); } }, "Restaurer")
            : h("button", { type: "button", class: "btn ghost", onclick: async () => { await updateMemory(item.id, { status: "archived" }, "Note archivée"); closeSheet(); } }, "Archiver"),
          confirmButton("Supprimer", "Confirmer la suppression", async () => { await deleteMemory(item.id); closeSheet(); }),
        ),
      );
    } else if (current.type === "password") {
      title = "Mot de passe";
      body = passwordForm("Changer le mot de passe", () => { closeSheet(); toast("Mot de passe changé"); });
    } else if (current.type === "task") {
      const task = state.data.tasks.find((t) => t.id === current.id);
      if (!task) return null;
      title = "Tâche";
      body = h("div", null,
        taskForm(task, closeSheet),
        h("div", { class: "sheet-actions" },
          h("button", { type: "button", class: "btn ghost", onclick: async () => { await toggleTask(task); closeSheet(); } }, task.status === "done" ? "Remettre à faire" : "Marquer terminée"),
          confirmButton("Supprimer", "Confirmer la suppression", async () => { await deleteTask(task.id); closeSheet(); }),
        ),
      );
    }
    return h("div", { class: "sheet-backdrop", onclick: (event) => { if (event.target === event.currentTarget) closeSheet(); } },
      h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title },
        h("div", { class: "sheet-head" }, h("h2", null, title), h("button", { type: "button", class: "btn ghost small", onclick: closeSheet }, "Fermer")),
        body,
      ),
    );
  }

  // -------------------------------------------------------------------------
  // Connexion : email et mot de passe. Premier mot de passe (ou oubli) par lien email.
  // -------------------------------------------------------------------------

  function appUrl() {
    return location.origin + location.pathname;
  }

  function isStandalone() {
    return window.navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  }

  // Le lien reçu par email revient sur l'app avec la session (ou une erreur) dans l'URL.
  function takeAuthRedirect() {
    const hash = location.hash.replace(/^#/, "");
    const search = location.search.replace(/^\?/, "");
    const pick = (raw) => (/(^|&)(access_token|error_code|error_description)=/.test(raw) ? Object.fromEntries(new URLSearchParams(raw)) : null);
    const found = pick(hash) || pick(search);
    if (found) history.replaceState(null, "", location.pathname + "#aujourdhui");
    return found;
  }

  function loginShell(...children) {
    return h("main", { class: "login" },
      h("div", { class: "login-brand" },
        h("img", { class: "mark", src: "icons/logo-a.png", alt: "" }),
        h("span", { class: "logo big" }, "ALFRED"),
        h("p", { class: "muted" }, "Personal Intelligence System"),
      ),
      ...children,
    );
  }

  function emailInput() {
    return h("input", { type: "email", required: true, autocomplete: "username", inputmode: "email", value: state.ui.loginEmail, placeholder: "vous@exemple.fr", "aria-label": "Adresse email" });
  }

  function setLoginStep(step) {
    state.ui.loginStep = step;
    state.ui.loginNotice = "";
    render();
  }

  function viewLogin() {
    const step = state.ui.loginStep;
    const notice = state.ui.loginNotice ? h("p", { class: "notice" }, state.ui.loginNotice) : null;

    if (step === "sent") {
      return loginShell(card("Email envoyé", null,
        h("p", null, `Si un compte existe pour ${state.ui.loginEmail}, un email vient de partir.`),
        h("p", { class: "muted small" }, "Ouvrez le lien qu'il contient sur cet iPhone : Safari s'ouvrira pour vous laisser choisir votre mot de passe. L'email peut mettre une ou deux minutes à arriver ; regardez aussi dans les indésirables."),
        h("div", { class: "form-actions" }, h("button", { type: "button", class: "btn ghost", onclick: () => setLoginStep("password") }, "Retour à la connexion")),
      ));
    }

    const email = emailInput();

    if (step === "reset") {
      const form = h("form", {
        class: "form",
        onsubmit: async (event) => {
          event.preventDefault();
          const button = form.querySelector("button[type=submit]");
          button.disabled = true;
          try {
            const value = email.value.trim().toLowerCase();
            const { error } = await sb.auth.resetPasswordForEmail(value, { redirectTo: appUrl() });
            if (error) throw error;
            state.ui.loginEmail = value;
            setLoginStep("sent");
          } catch (error) {
            toast(errorText(error), "error");
          } finally {
            button.disabled = false;
          }
        },
      },
        notice,
        h("p", { class: "muted small" }, "Vous recevrez un lien par email pour choisir votre mot de passe."),
        field("Adresse email", email),
        h("div", { class: "form-actions" },
          h("button", { type: "button", class: "btn ghost", onclick: () => setLoginStep("password") }, "Annuler"),
          h("button", { type: "submit", class: "btn primary" }, "Recevoir le lien"),
        ),
      );
      return loginShell(card("Première connexion", null, form));
    }

    const password = h("input", { type: "password", required: true, autocomplete: "current-password", placeholder: "Mot de passe", "aria-label": "Mot de passe" });
    const form = h("form", {
      class: "form",
      onsubmit: async (event) => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const value = email.value.trim().toLowerCase();
          state.ui.loginEmail = value;
          const { error } = await sb.auth.signInWithPassword({ email: value, password: password.value });
          if (error) throw error;
        } catch (error) {
          toast(errorText(error), "error");
        } finally {
          button.disabled = false;
        }
      },
    },
      notice,
      field("Adresse email", email),
      field("Mot de passe", password),
      h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn primary" }, "Se connecter")),
      h("div", { class: "form-actions start" },
        h("button", { type: "button", class: "btn link", onclick: () => { state.ui.loginEmail = email.value.trim().toLowerCase(); setLoginStep("reset"); } }, "Première connexion ou mot de passe oublié"),
      ),
    );
    return loginShell(card("Connexion", null, form));
  }

  function passwordForm(submitLabel, onDone) {
    const user = state.session && state.session.user;
    const username = h("input", { type: "email", autocomplete: "username", value: (user && user.email) || "", hidden: true, readonly: true, tabindex: -1, "aria-hidden": "true" });
    const first = h("input", { type: "password", required: true, autocomplete: "new-password", "aria-label": "Nouveau mot de passe" });
    const second = h("input", { type: "password", required: true, autocomplete: "new-password", "aria-label": "Confirmation du mot de passe" });
    const form = h("form", {
      class: "form",
      onsubmit: async (event) => {
        event.preventDefault();
        if (first.value.length < PASSWORD_MIN) return toast(`${PASSWORD_MIN} caractères minimum.`, "error");
        if (first.value !== second.value) return toast("Les deux mots de passe ne correspondent pas.", "error");
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const { error } = await sb.auth.updateUser({ password: first.value });
          if (error) throw error;
          onDone();
        } catch (error) {
          toast(errorText(error), "error");
        } finally {
          button.disabled = false;
        }
      },
    },
      username,
      field("Nouveau mot de passe", first),
      field("Confirmation", second),
      h("p", { class: "muted small" }, `${PASSWORD_MIN} caractères minimum. Le trousseau de l'iPhone peut en proposer un et le retenir pour vous.`),
      h("div", { class: "form-actions" }, h("button", { type: "submit", class: "btn primary" }, submitLabel)),
    );
    return form;
  }

  function viewPasswordSetup() {
    if (state.ui.passwordSetup === "done") {
      return loginShell(card("Mot de passe enregistré", null,
        isStandalone()
          ? h("p", null, "Vous êtes connecté.")
          : [
              h("p", null, "Ouvrez maintenant ALFRED depuis l'écran d'accueil de l'iPhone et connectez-vous avec votre email et ce mot de passe."),
              h("p", { class: "muted small" }, "Si l'icône n'est pas encore sur l'écran d'accueil : bouton Partager de Safari, puis « Sur l'écran d'accueil »."),
            ],
        h("div", { class: "form-actions" }, h("button", { type: "button", class: "btn ghost", onclick: () => { state.ui.passwordSetup = null; render(); loadAll(); } }, "Continuer ici")),
      ));
    }
    return loginShell(card("Choisissez votre mot de passe", null,
      h("p", { class: "muted small" }, "Il servira à vous connecter à ALFRED."),
      passwordForm("Enregistrer", () => { state.ui.passwordSetup = "done"; render(); }),
    ));
  }

  async function signOut() {
    await sb.auth.signOut();
    try {
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(QUEUE_KEY);
      localStorage.removeItem(FEED_KEY);
    } catch {
      // Ignoré.
    }
    state.data = emptyData();
    state.chat = emptyChat();
    state.ui.chatDraft = "";
    state.feed = null;
    state.feedError = null;
    state.syncedAt = null;
    state.ui.loginStep = "password";
    render();
  }

  // -------------------------------------------------------------------------
  // Rendu et démarrage
  // -------------------------------------------------------------------------

  const VIEWS = {
    aujourdhui: viewToday,
    memoire: viewMemory,
    alfred: viewAlfred,
    taches: viewTasks,
    agenda: viewAgenda,
    plus: viewMore,
    projets: viewProjects,
    marches: viewMarkets,
    actualites: viewNews,
    reglages: viewSettings,
  };

  function render() {
    const root = document.getElementById("app");
    if (!state.session) {
      root.replaceChildren(viewLogin());
      return;
    }
    if (state.ui.passwordSetup) {
      root.replaceChildren(viewPasswordSetup(), document.getElementById("toast") || document.createTextNode(""));
      return;
    }
    const route = currentRoute();
    const scroll = window.scrollY;
    const sameRoute = root.dataset.route === route;
    // La zone de saisie d'Alfred garde le focus (et le clavier de l'iPhone) quand la vue se redessine.
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.focusKey : null;
    const selection = focusKey ? [active.selectionStart, active.selectionEnd] : null;
    root.dataset.route = route;
    root.replaceChildren(VIEWS[route](), tabBar(route), sheet() || document.createTextNode(""));
    if (route === "alfred" && (!sameRoute || state.ui.chatScroll)) {
      state.ui.chatScroll = false;
      window.scrollTo(0, document.documentElement.scrollHeight);
    } else {
      window.scrollTo(0, sameRoute ? scroll : 0);
    }
    if (focusKey) {
      const again = root.querySelector(`[data-focus-key="${focusKey}"]`);
      if (again && !again.disabled) {
        again.focus({ preventScroll: true });
        try {
          again.setSelectionRange(selection[0], selection[1]);
        } catch {
          // Champ sans sélection : ignoré.
        }
      }
    }
  }

  async function start() {
    loadCache();
    const redirect = takeAuthRedirect();
    if (redirect && redirect.access_token && redirect.refresh_token) {
      const { error } = await sb.auth.setSession({ access_token: redirect.access_token, refresh_token: redirect.refresh_token });
      if (error) {
        state.ui.loginStep = "reset";
        state.ui.loginNotice = "Ce lien n'est plus valable. Demandez-en un nouveau.";
      } else if (redirect.type === "recovery" || redirect.type === "invite") {
        state.ui.passwordSetup = "choose";
      }
    } else if (redirect) {
      state.ui.loginStep = "reset";
      state.ui.loginNotice = redirect.error_code === "otp_expired"
        ? "Ce lien a expiré ou a déjà servi. Demandez-en un nouveau."
        : "Ce lien n'est pas valable. Demandez-en un nouveau.";
    }
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    render();
    if (state.session && !state.ui.passwordSetup) loadAll();

    sb.auth.onAuthStateChange((event, session) => {
      const wasSignedIn = Boolean(state.session);
      state.session = session;
      if (event === "SIGNED_IN" && !wasSignedIn) {
        render();
        loadAll();
      } else if (event === "SIGNED_OUT") {
        render();
      }
    });

    window.addEventListener("hashchange", () => {
      state.ui.sheet = null;
      render();
    });
    window.addEventListener("online", () => {
      state.offline = false;
      loadAll();
    });
    window.addEventListener("offline", () => {
      state.offline = true;
      render();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.session && navigator.onLine) loadAll();
    });

    if ("serviceWorker" in navigator && location.protocol === "https:") {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  start();
})();
