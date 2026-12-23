// Verbindung zu Pitwall (Supabase): Anmeldung, Rennen finden, Stintplan laden,
// Ereignisse schreiben, Live-Kanal pro Team (Fahrer-Stream alle 5 s + Presence).
const { createClient } = require('@supabase/supabase-js');
const zlib = require('zlib');
const P = require('./plan');

const SUPABASE_URL = 'https://ieufpcrfvwacayrlieos.supabase.co';
const SUPABASE_KEY = 'sb_publishable_nJjfh-bU2mQoJfn4AIYMHw_QRjRU9rq';
const DRIVER_STALE_MS = 12000;
const FLUSH_MS = 15000;
const TRACK_MS = 2000;

// Netz weg / Zeitüberschreitung / Server kurz nicht da: erneut versuchen lohnt sich. Datenbankfehler (mit Postgres-Code) nicht.
function isNetworkError(e) {
  const code = String((e && e.code) || '');
  if (/^(08|53|57P|40001|40P01)/.test(code)) return true;   // Verbindung, Ressourcen, Neustart, Deadlock
  if (code) return false;
  return true;   // ohne Code: geworfen (fetch failed, Zeitüberschreitung) oder Gateway-Fehler
}

class Sync {
  // storage: { getItem, setItem, removeItem } (verschlüsselt im Hauptprozess)
  constructor({ storage, onChange, log = () => {}, version = '' }) {
    this.onChange = onChange || (() => {});
    this.version = version;   // wird mit der Anwesenheit gemeldet, damit das Team veraltete Apps sieht
    this.log = log;
    // Jede Antwort trägt die Serverzeit (Kopfzeile Date, auf die Sekunde): so kennt die App die Abweichung ihrer Uhr
    // ab der ersten Anfrage, nicht erst, wenn andere Apps Laps schreiben.
    const timedFetch = (...a) => fetch(...a).then(r => { const d = r.headers && r.headers.get('date'); if (d) this.noteServerTime(d, 1000); return r; });
    this.db = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      global: { fetch: timedFetch },
    });
    this.user = null; this.profile = null;
    this.races = []; this.team = null; this.event = null;
    this.stints = []; this.members = []; this.incidents = []; this.comments = []; this.planChanges = []; this.live = null; this.laps = [];
    this.presence = {}; this.driverData = null; this.driverAt = 0;
    this.dbChannel = null; this.liveChannel = null; this.online = false; this.pending = [];
    this.role = 'spotter'; this.openStint = null;
    if (this.clockSkew == null) this.clockSkew = 0;
  }

  // Abweichung der PC-Uhr von der Datenbank-Uhr, gemessen an Zeitstempeln, die die Datenbank selbst setzt
  // (recorded_at, created_at). Kleinster Wert der letzten Messungen = ohne Übertragungszeit. Rennen 20.12.: eine Uhr ging 4 min vor.
  // resolution: Zeitangabe auf die Sekunde abgeschnitten (Kopfzeile) -> halbe Sekunde dazu.
  noteServerTime(iso, resolution = 0) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return;
    this.skewSamples = [...(this.skewSamples || []), Date.now() - t - resolution / 2].slice(-10);
    this.clockSkew = Math.min(...this.skewSamples);
  }

  serverNow() { return Date.now() - (this.clockSkew || 0); }

  emit() { this.onChange(this.state()); }

  state() {
    return {
      user: this.user ? { id: this.user.id, email: this.user.email, name: this.profile?.username || '' } : null,
      races: this.races, team: this.team, event: this.event, stints: this.stints, members: this.members,
      incidents: this.incidents, comments: this.comments, planChanges: this.planChanges, live: this.live,
      presence: Object.values(this.presence), driverData: this.driverFresh() ? this.driverData : null,
      canReserve: !!this.teamsEdit && this.isMember(), online: this.online, pending: this.pending.length, planRev: this.planRev || 0, isMember: this.isMember(), clockSkew: this.clockSkew || 0,
    };
  }

  isMember() { return !!(this.user && this.members.some(m => m.user_id === this.user.id)); }
  driverFresh() { return this.driverData && Date.now() - this.driverAt < DRIVER_STALE_MS; }

  async init() {
    const { data } = await this.db.auth.getSession();
    if (data.session) await this.afterLogin(data.session.user);
    this.db.auth.onAuthStateChange((_e, session) => {
      if (!session && this.user) { this.user = null; this.leave(); this.emit(); }
    });
    return !!this.user;
  }

  async signIn(email, password) {
    const { data, error } = await this.db.auth.signInWithPassword({ email, password });
    if (error) return { ok: false, error: error.message };
    await this.afterLogin(data.user);
    return { ok: true };
  }

  async signOut() { await this.leave(); await this.db.auth.signOut(); this.user = null; this.profile = null; this.races = []; this.emit(); }

  async afterLogin(user) {
    this.user = user; this.online = true;
    const { data } = await this.db.from('profiles').select('id, username').eq('id', user.id).maybeSingle();
    this.profile = data;
    await this.loadRaces();
  }

  // Rennen dieses Nutzers von gestern bis in 7 Tagen, das laufende/nächste zuerst.
  async loadRaces() {
    if (!this.user) return [];
    const { data: mine, error } = await this.db.from('team_event_members').select('team_id').eq('user_id', this.user.id);
    if (error) { this.online = false; this.log('loadRaces', error.message); this.emit(); return []; }
    const ids = (mine || []).map(m => m.team_id);
    if (!ids.length) { this.races = []; this.emit(); return []; }
    const from = new Date(Date.now() - 24 * 3600e3).toISOString();
    const to = new Date(Date.now() + 7 * 24 * 3600e3).toISOString();
    const { data: teams } = await this.db.from('team_event_teams')
      .select('id, name, car, slot_time, car_number, team_events(id, name, track, duration_minutes, event_date, game, practice_minutes, qualifying_minutes)')
      .in('id', ids).gte('slot_time', from).lte('slot_time', to).order('slot_time');
    const now = Date.now();
    this.races = (teams || []).map(t => {
      const ev = t.team_events || {};
      const start = new Date(t.slot_time).getTime() + ((Number(ev.practice_minutes) || 0) + (Number(ev.qualifying_minutes) || 0)) * 60000;
      const end = start + (t.team_events?.duration_minutes || 0) * 60000;
      return { teamId: t.id, teamName: t.name, car: t.car, carNumber: t.car_number, start, end, eventName: t.team_events?.name, track: t.team_events?.track, running: now >= start - 2 * 3600e3 && now <= end + 3600e3 };
    }).filter(r => r.end + 3600e3 >= now);
    this.emit();
    return this.races;
  }

  // Automatisch: laufendes Rennen, sonst das nächste.
  pickRace(preferredTeamId) {
    if (preferredTeamId && this.races.some(r => r.teamId === preferredTeamId)) return preferredTeamId;
    return (this.races.find(r => r.running) || this.races[0] || {}).teamId || null;
  }

  async selectRace(teamId, role = 'spotter') {
    await this.leave();
    this.role = role; this.wantTeam = teamId || null;
    if (!teamId) { this.team = null; this.emit(); return; }
    await this.loadTeam(teamId);
    this.subscribe(teamId);
  }

  // Jeder Ladevorgang bekommt eine Nummer: Antwortet ein älterer (z. B. vom vorigen Rennen) später, wird er verworfen.
  async loadTeam(teamId) {
    const seq = this.loadSeq = (this.loadSeq || 0) + 1;
    const current = () => seq === this.loadSeq && (this.wantTeam === undefined || this.wantTeam === teamId);
    const { data: team, error } = await this.db.from('team_event_teams').select('*, team_events(*)').eq('id', teamId).maybeSingle();
    if (!current()) return;
    if (error || !team) { this.online = false; this.emit(); return; }
    this.online = true;
    this.event = team.team_events; delete team.team_events; this.team = team;
    this.team.raceStart = new Date(team.slot_time).getTime() + ((Number(this.event?.practice_minutes) || 0) + (Number(this.event?.qualifying_minutes) || 0)) * 60000;
    const [st, mem, inc, pc, live, laps] = await Promise.all([
      this.db.from('team_stints').select('*').eq('team_id', teamId).order('position'),
      this.db.from('team_event_members').select('id, user_id, manual_name, profiles(username)').eq('team_id', teamId),
      this.db.from('team_incidents').select('*').eq('team_id', teamId).order('occurred_at'),
      this.db.from('team_plan_changes').select('*').eq('team_id', teamId).order('created_at', { ascending: false }).limit(10),
      this.db.from('team_live').select('*').eq('team_id', teamId).maybeSingle(),
      this.allLaps(teamId),
    ]);
    if (!current()) return;
    // Eine Abfrage gescheitert (Netz kurz weg): alten Stand behalten statt mit leerem Plan weiterzumachen.
    const failed = [st, mem, inc, pc, live].find(r => r.error);
    if (failed) { this.log('loadTeam', failed.error.message); this.online = false; this.emit(); return; }
    this.stints = st.data || [];
    this.members = (mem.data || []).map(m => ({ id: m.id, user_id: m.user_id, name: m.profiles?.username || m.manual_name || '' }));
    this.incidents = inc.data || [];
    this.planChanges = pc.data || [];
    this.live = live.data || null;
    if (!laps.error) this.laps = laps.data || [];
    this.applyRaceStart();
    this.planRev = (this.planRev || 0) + 1;
    await this.loadComments();
    if (!current()) return;
    this.emit();
    this.loadRight();
  }

  // Recht „Teamdaten ändern“ (Pitwall): nur damit lässt sich die Reserve umstellen. Die Datenbank prüft es noch einmal.
  async loadRight() {
    const id = this.user?.id;
    if (!id || this.rightFor === id) return;
    this.teamsEdit = false;
    try {
      const { data, error } = await this.db.rpc('has_right', { p_key: 'teams_edit' });
      if (error || this.user?.id !== id) return;
      this.rightFor = id; this.teamsEdit = data === true; this.emit();
    } catch { /* bleibt nur zum Ansehen */ }
  }

  async loadComments() {
    const ids = this.stints.map(s => s.id);
    if (!ids.length) { this.comments = []; return; }
    const { data } = await this.db.from('team_stint_comments').select('id, stint_id, user_id, body, created_at, incident_id').in('stint_id', ids).order('created_at');
    this.comments = data || [];
  }

  // Eine geänderte/neue Zeile aus Realtime in den lokalen Stand übernehmen.
  applyRow(table, row) {
    const upsert = (list, sort) => { const i = list.findIndex(x => x.id === row.id); const out = list.slice(); if (i >= 0) out[i] = { ...out[i], ...row }; else out.push(row); return out.sort(sort); };
    if (table === 'team_stints') { this.stints = upsert(this.stints, (a, b) => a.position - b.position); this.planRev = (this.planRev || 0) + 1; }
    else if (table === 'team_incidents') this.incidents = upsert(this.incidents, (a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)));
    else if (table === 'team_plan_changes') { this.planChanges = upsert(this.planChanges, (a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 10); this.planRev = (this.planRev || 0) + 1; }
    else if (table === 'team_event_teams') {
      this.team = { ...this.team, ...row };
      this.applyRaceStart(); this.planRev = (this.planRev || 0) + 1;
    }
  }

  applyDelete(table, old) {
    if (!old || !old.id) return false;
    if (table === 'team_stints') {
      const n = this.stints.length;
      this.stints = this.stints.filter(s => s.id !== old.id);
      this.comments = this.comments.filter(c => c.stint_id !== old.id);
      if (this.stints.length !== n) this.planRev = (this.planRev || 0) + 1;
      return this.stints.length !== n;
    }
    if (table === 'team_incidents') { const n = this.incidents.length; this.incidents = this.incidents.filter(i => i.id !== old.id); return this.incidents.length !== n; }
    return false;
  }

  subscribe(teamId) {
    const refresh = () => { clearTimeout(this.refreshTimer); this.refreshTimer = setTimeout(() => this.loadTeam(teamId), 300); };
    this.dbChannel = this.db.channel('spotter-db-' + teamId);
    // Löschungen liefert Supabase nicht an gefilterte Abos und nur mit der ID: ungefiltert hören, nur eigene Zeilen zählen.
    const known = {
      team_stints: id => this.stints.some(s => s.id === id), team_incidents: id => this.incidents.some(i => i.id === id),
      team_laps: id => this.laps.some(l => l.id === id), team_event_members: id => this.members.some(m => m.id === id),
    };
    // Stintplan, Plan-Änderungen, Teamwerte und Vorfälle: die Zeile aus der Meldung direkt übernehmen statt alles neu zu laden.
    // Vorher: jede Meldung -> 300 ms warten -> 3 Abfragen nacheinander (Team, 6 Tabellen, Kommentare). Pitwall schreibt bei
    // einer Lap-Änderung mehrere Stints nacheinander, jede Meldung schob das Neuladen weiter nach hinten (Overlay kam spät).
    // Gekürzte Meldung (Supabase lässt bei zu großen Zeilen Felder weg und setzt errors): dann wie bisher neu laden.
    const local = (table, p) => {
      if (!this.team || this.team.id !== teamId) return;
      if (p.errors && p.errors.length) return refresh();
      if (p.eventType === 'DELETE') return this.applyDelete(table, p.old) ? this.emit() : undefined;
      if (!p.new || !p.new.id) return refresh();
      this.applyRow(table, p.new);
      this.emit();
    };
    for (const [table, has] of Object.entries(known))
      this.dbChannel.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, p => {
        if (!p.old || !has(p.old.id)) return;
        if (table === 'team_stints' || table === 'team_incidents') local(table, { ...p, eventType: 'DELETE' }); else refresh();
      });
    this.dbChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'team_event_members', filter: 'team_id=eq.' + teamId }, () => refresh());
    for (const table of ['team_stints', 'team_incidents', 'team_plan_changes', 'team_event_teams'])
      this.dbChannel.on('postgres_changes', { event: '*', schema: 'public', table, filter: (table === 'team_event_teams' ? 'id' : 'team_id') + '=eq.' + teamId }, p => {
        if (table === 'team_incidents' && p.eventType === 'INSERT' && p.new) this.noteServerTime(p.new.created_at);
        if (p.eventType === 'DELETE') return;   // kommt über die ungefilterten Löschungen oben
        local(table, p);
      });
    // team_live ändert sich nach jeder Lap: nur diese Zeile übernehmen, nicht das ganze Team neu laden.
    this.dbChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'team_live', filter: 'team_id=eq.' + teamId }, p => {
      if (!this.team || this.team.id !== teamId) return;
      if (p.new && p.new.team_id === teamId) { this.live = p.new; this.applyRaceStart(); this.emit(); } else refresh();
    });
    // Laps anderer Apps im Team (z. B. zweiter Spotter) direkt übernehmen, ohne alles neu zu laden.
    // Auch Korrekturen (z. B. Stint nachträglich umgebucht, Rennen 20.12.) übernehmen.
    this.dbChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'team_laps', filter: 'team_id=eq.' + teamId }, p => {
      if (!p.new || p.new.lap == null) return;
      if (p.eventType === 'INSERT') this.noteServerTime(p.new.recorded_at);
      const i = this.laps.findIndex(l => l.lap === p.new.lap);
      if (i >= 0) { if (p.eventType === 'UPDATE') this.laps[i] = { ...this.laps[i], ...p.new }; }
      else { this.laps.push(p.new); this.laps.sort((a, b) => a.lap - b.lap); }
    });
    this.dbChannel.on('postgres_changes', { event: '*', schema: 'public', table: 'team_stint_comments' }, p => {
      const sid = (p.new && p.new.stint_id) || (p.old && p.old.stint_id);
      if (!sid || !this.stints.some(s => s.id === sid)) return;
      // Nur die Kommentare neu holen, nicht das ganze Team.
      clearTimeout(this.commentTimer);
      this.commentTimer = setTimeout(() => this.loadComments().then(() => { if (this.team && this.team.id === teamId) this.emit(); }).catch(() => {}), 300);
    });
    // Nach einem Verbindungsabbruch kommen verpasste Änderungen nicht nach: dann einmal alles neu laden.
    let joined = false;
    this.dbChannel.subscribe(status => {
      if (status === 'SUBSCRIBED') { if (joined) refresh(); joined = true; this.online = true; this.flush(); }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') this.log('realtime', status);
      this.emit();
    });

    // Privater Kanal nur für Teammitglieder (Policy in der Datenbank).
    this.liveChannel = this.db.channel('team-live:' + teamId, { config: { private: true, presence: { key: this.user.id } } });
    this.liveChannel
      .on('presence', { event: 'sync' }, () => {
        const st = this.liveChannel.presenceState();
        this.presence = {};
        for (const [key, metas] of Object.entries(st)) this.presence[key] = { user_id: key, ...metas[metas.length - 1] };
        this.emit();
      })
      .on('broadcast', { event: 'driver' }, ({ payload }) => { this.driverData = { ...(this.driverFresh() ? this.driverData : {}), ...payload, at: Date.now() }; this.driverAt = Date.now(); this.emit(); })
      .subscribe(async status => {
        if (status === 'SUBSCRIBED') await this.track();
      });
  }

  // Anwesenheit höchstens alle 2 s melden, der letzte Stand kommt immer an. Rennen 20.12.: Rolle sprang beim Wechsel
  // hin und her -> Supabase sperrte die App wegen zu vieler Meldungen (ClientPresenceRateLimitReached).
  async track() {
    if (!this.liveChannel || !this.isMember()) return;
    const wait = TRACK_MS - (Date.now() - (this.trackedAt || 0));
    if (wait > 0) {
      if (!this.trackTimer) this.trackTimer = setTimeout(() => { this.trackTimer = null; this.track(); }, wait);
      return;
    }
    this.trackedAt = Date.now();
    const ch = this.liveChannel;
    await ch.track({ role: this.role, name: this.profile?.username || '', user_id: this.user.id, openStint: this.openStint, version: this.version, at: Date.now() });
  }

  async setRole(role) { if (role !== this.role) { this.role = role; await this.track(); } }
  async setOpenStint(id) { if (id !== this.openStint) { this.openStint = id; await this.track(); } }

  async leave() {
    clearTimeout(this.refreshTimer); clearTimeout(this.commentTimer); clearTimeout(this.trackTimer); this.trackTimer = null; this.trackedAt = 0;
    if (this.dbChannel) await this.db.removeChannel(this.dbChannel);
    if (this.liveChannel) await this.db.removeChannel(this.liveChannel);
    this.dbChannel = this.liveChannel = null; this.presence = {}; this.driverData = null;
  }

  // Fahrer-PC: alle 5 s nur geänderte Werte senden.
  sendDriver(payload) {
    if (!this.liveChannel || !this.isMember()) return;
    this.liveChannel.send({ type: 'broadcast', event: 'driver', payload: { ...payload, role: 'driver', name: this.profile?.username || '', slot: payload.slot, at: Date.now() } });
  }

  // Alle Laps des Rennens: Supabase liefert höchstens 1000 Zeilen pro Anfrage, deshalb in Teilen laden.
  async allLaps(teamId) {
    const out = [], PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const r = await this.db.from('team_laps').select('id, lap, lap_time, valid, clean, pit, yellow, stint_position, driver_name, ve, fuel, class_position, damage_pct, recorded_at')
        .eq('team_id', teamId).order('lap').range(from, from + PAGE - 1);
      if (r.error) return r;
      out.push(...(r.data || []));
      if (!r.data || r.data.length < PAGE) return { data: out, error: null };
    }
  }

  // Wer schreibt Ereignisse? Fahrer-PC (live), sonst der eingetragene Spotter des Stints, sonst der erste Spotter.
  isWriter(currentStint) {
    if (!this.user || !this.isMember()) return false;
    const people = Object.values(this.presence);
    const driver = people.find(p => p.role === 'driver');
    if (driver) return driver.user_id === this.user.id;
    if (this.role === 'driver') return true;
    const spotters = people.filter(p => p.role === 'spotter').map(p => p.user_id).sort();
    if (currentStint && currentStint.spotter_id && spotters.includes(currentStint.spotter_id)) return currentStint.spotter_id === this.user.id;
    return !spotters.length || spotters[0] === this.user.id;
  }

  // Schreiben mit Warteschlange, falls Pitwall gerade nicht erreichbar ist.
  // Nur Netzfehler kommen in die Warteschlange: Lehnt die Datenbank ab (Recht, Regel), hilft Wiederholen nicht –
  // das wird protokolliert, statt endlos wiederholt und als „offline“ angezeigt.
  // Jeder Auftrag bindet sein Team beim Anlegen (nicht beim Senden), sonst landet er nach einem Rennwechsel beim falschen Team.
  async write(label, fn) {
    try {
      const { error } = await fn();
      if (error) throw error;
      this.online = true;
      return true;
    } catch (e) {
      this.log('write', label, e.code || '', e.message || e);
      if (!isNetworkError(e)) return false;
      this.online = false; this.pending.push({ label, fn, at: Date.now() }); this.emit();
      if (!this.flushTimer) this.flushTimer = setInterval(() => { if (this.pending.length && !this.flushing) this.flush(); }, FLUSH_MS);
      return false;
    }
  }

  async flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      const queue = this.pending; this.pending = [];
      for (const job of queue) await this.write(job.label, job.fn);
    } finally { this.flushing = false; }
    if (!this.pending.length && this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    this.emit();
  }

  // ---- Schreiben ----
  // Jede Lap genau einmal: laufen mehrere Apps, gewinnt die erste, die anderen werden ignoriert.
  addLap(row) {
    if (!this.team || this.laps.some(l => l.lap === row.lap)) return;
    this.laps.push(row); this.laps.sort((a, b) => a.lap - b.lap);
    const team_id = this.team.id;
    return this.write('Lap', () => this.db.from('team_laps').upsert({ team_id, ...row }, { onConflict: 'team_id,lap', ignoreDuplicates: true }));
  }

  updateStint(id, patch, label = 'Stint') { return this.write(label, () => this.db.from('team_stints').update(patch).eq('id', id)); }

  // Echter Rennstart aus team_live hat Vorrang vor dem Plan (Slot + Training + Quali).
  applyRaceStart() {
    if (!this.team) return;
    const real = this.live && this.live.race_started_at ? new Date(this.live.race_started_at).getTime() : NaN;
    this.team.raceStart = Number.isFinite(real) ? real : new Date(this.team.slot_time).getTime() + ((Number(this.event?.practice_minutes) || 0) + (Number(this.event?.qualifying_minutes) || 0)) * 60000;
  }

  // Grüne Flagge im Rennen erkannt: Start an Pitwall melden (nur bei mehr als 1 min Abweichung).
  reportRaceStart(ms) {
    if (!this.team || !this.user) return;
    const cur = this.live && this.live.race_started_at ? new Date(this.live.race_started_at).getTime() : NaN;
    if (Number.isFinite(cur) && Math.abs(cur - ms) < 60000) return;
    const iso = new Date(ms).toISOString();
    const team_id = this.team.id, updated_by = this.user.id;
    this.live = { ...(this.live || {}), race_started_at: iso };
    this.applyRaceStart();
    this.log('race start', iso);
    // Die Datenbank lehnt unpassende Starts ab (Trigger on_team_live_race_start) und behält den alten: den gespeicherten übernehmen.
    return this.write('Rennstart', async () => {
      const r = await this.db.from('team_live').upsert({ team_id, updated_at: new Date(this.serverNow()).toISOString(), updated_by, race_started_at: iso }).select('race_started_at').maybeSingle();
      if (!r.error && r.data && this.team && this.team.id === team_id) {
        this.live = { ...(this.live || {}), race_started_at: r.data.race_started_at };
        this.applyRaceStart();
        if (new Date(r.data.race_started_at).getTime() !== ms) this.log('race start abgelehnt, bleibt', r.data.race_started_at);
      }
      return r;
    });
  }

  upsertLive(row) {
    if (!this.team) return;
    const team_id = this.team.id, updated_by = this.user.id;
    return this.write('Live', () => this.db.from('team_live').upsert({ team_id, updated_at: new Date(this.serverNow()).toISOString(), updated_by, ...row }));
  }

  // Automatische Vorfälle: Gibt es schon einen aus der App in derselben Lap (±1) und den letzten 90 s –
  // auch von einer anderen App im Team –, wird er ergänzt statt doppelt angelegt.
  // Derselbe Vorfall: Lap ±1 und kurz nacheinander – in Datenbank-Zeit, damit eine falsche PC-Uhr nicht stört
  // (Rennen 20.12.: Uhr 4 min vor -> derselbe Treffer doppelt). Zwei echte Treffer in einer Lap bleiben getrennt.
  // Kontakt/Schaden: 10 s (Arved; andere Apps melden denselben Treffer nach wenigen Sekunden, der nächste Kontakt ist ein neuer); langsame Lap: bis 2 min (Kontakt früher in der Lap).
  findAppIncident(lap, at = this.serverNow(), windowMs = 10000) {
    return this.incidents.filter(i => i.source === 'app' && i.lap != null && Math.abs(i.lap - lap) <= 1
      && Math.abs(at - new Date(i.created_at || i.occurred_at).getTime()) < windowMs)
      .sort((x, y) => new Date(y.occurred_at) - new Date(x.occurred_at))[0] || null;
  }

  // Derselbe Schadenssprung (z. B. „→ 19 %“) steht schon bei einem Vorfall dieser Lap: dann ist es derselbe Treffer,
  // auch wenn eine andere App ihn ein paar Sekunden später meldet (Rennen 20.12.: 8 s). Ein neuer Treffer ändert den Schaden erneut.
  findDamageIncident(lap, pct) {
    return this.incidents.find(i => i.lap != null && Math.abs(i.lap - lap) <= 1 && new RegExp(`→ ${pct} %`).test(i.body || '')) || null;
  }

  // Legt den Vorfall mit eigener ID an und merkt ihn sofort lokal (für Ergänzungen und gegen Doppelte).
  addIncident(row) {
    if (!this.team) return null;
    const full = { id: require('crypto').randomUUID(), team_id: this.team.id, created_by: this.user.id, ...row };
    this.incidents.push(full); this.emit();
    this.write('Vorfall', () => this.db.from('team_incidents').insert(full));
    return full;
  }

  updateIncident(id, patch) {
    const loc = this.incidents.find(i => i.id === id);
    if (loc) Object.assign(loc, patch);
    return this.write('Vorfall', () => this.db.from('team_incidents').update(patch).eq('id', id));
  }

  addComment(stintId, body, incidentId = null) {
    const user_id = this.user.id;
    return this.write('Kommentar', () => this.db.from('team_stint_comments').insert({ stint_id: stintId, user_id, body, incident_id: incidentId }));
  }

  // Planänderung mit Sicherung für Rückgängig.
  async applyPlanChange({ reason, patches, newStints = [], deletes = [], from_position = null, to_position = null, lap_time = null }) {
    if (!this.team) return false;
    const ids = new Set([...patches.map(p => p.id), ...deletes]);
    // Format wie Pitwall: Array ganzer Stint-Zeilen vor der Änderung, from_position immer gesetzt.
    const before = this.stints.filter(s => ids.has(s.id));
    const fromPos = from_position ?? Math.min(...before.map(s => s.position), ...newStints.map(s => s.position ?? Infinity));
    const { data: change, error } = await this.db.from('team_plan_changes')
      .insert({ team_id: this.team.id, created_by: this.user.id, reason, from_position: Number.isFinite(fromPos) ? fromPos : null, to_position, stints_before: before, ...(lap_time ? { lap_time } : {}) })
      .select().maybeSingle();
    // Ohne Sicherung kein Rückgängig: dann den Plan nicht ändern.
    if (error || !change) { this.log('plan change', error?.message || 'keine Sicherung'); return false; }
    for (const p of patches) { const { id, ...patch } = p; await this.updateStint(id, patch, reason); }
    if (newStints.length) { const r = await this.db.from('team_stints').insert(newStints); if (r.error) this.log('plan change insert', r.error.message); }
    // Gelöschte Stints liegen in stints_before, Rückgängig legt sie wieder an.
    if (deletes.length) { const r = await this.db.from('team_stints').delete().in('id', deletes); if (r.error) this.log('plan change delete', r.error.message); }
    await this.loadTeam(this.team.id);
    return change.id;
  }

  async undoPlanChange(changeId) {
    const { data: ch } = await this.db.from('team_plan_changes').select('*').eq('id', changeId).maybeSingle();
    if (!ch || ch.undone_at) return false;
    // Gleiche Regel wie Pitwall: neu angelegte Stints ab from_position löschen, alte Zeilen zurückschreiben.
    const before = Array.isArray(ch.stints_before) ? ch.stints_before : [];
    const keep = new Set(before.map(s => s.id));
    const since = new Date(ch.created_at).getTime() - 5000;
    if (ch.from_position != null) {
      for (const s of this.stints) {
        if (s.position >= ch.from_position && !keep.has(s.id) && new Date(s.created_at).getTime() >= since) { const r = await this.db.from('team_stints').delete().eq('id', s.id); if (r.error) this.log('undo delete', r.error.message); }
      }
    }
    // Gemessenes (Standzeit, echte Reifen, gefahrene Laps/Minuten) bleibt stehen – Rückgängig holt nur den Plan zurück. Wie Pitwall.
    const current = new Map(this.stints.map(s => [s.id, s]));
    for (const s of before) {
      const now = current.get(s.id);
      if (now) {
        const { id, team_id, created_at, pit_seconds, tires_actual, laps_by_app, consumption_per_lap, ...patch } = s;
        if (now.laps_by_app) { delete patch.laps; delete patch.duration_minutes; }
        await this.updateStint(id, patch, 'Rückgängig');
      } else {
        const r = await this.db.from('team_stints').insert(s);
        if (r.error) this.log('undo insert', r.error.message);
      }
    }
    const mark = await this.db.from('team_plan_changes').update({ undone_at: new Date(this.serverNow()).toISOString(), undone_by: this.user.id }).eq('id', changeId);
    if (mark.error) this.log('undo mark', mark.error.message);
    await this.loadTeam(this.team.id);
    return true;
  }

  // Geteilte Trainingsrunden: Datei im privaten Bucket, Zeile in training_laps.
  // Das Setup geht nur mit, wenn man es für diese Runde ausdrücklich angehakt hat.
  async shareLap(meta, gz, withSetup = false) {
    if (!this.user) return { ok: false, error: 'nicht angemeldet' };
    if (!withSetup) {
      try {
        const j = JSON.parse(zlib.gunzipSync(gz));
        if (j.setup || j.svm) { delete j.setup; delete j.svm; j.hasSetup = false; gz = zlib.gzipSync(JSON.stringify(j)); }
      } catch { return { ok: false, error: 'Lap-Datei ist beschädigt' }; }
    }
    const file_path = `${this.user.id}/${meta.id}.json.gz`;
    const up = await this.db.storage.from('training-laps').upload(file_path, gz, { contentType: 'application/gzip', upsert: false });
    if (up.error && !/exist|duplicate/i.test(up.error.message)) return { ok: false, error: up.error.message };
    const { error } = await this.db.from('training_laps').upsert({
      id: file_path, user_id: this.user.id, driver_name: this.profile?.username || null,
      track: meta.track, vehicle: meta.model || meta.vehicle, lap: meta.lap, lap_time: meta.time, s1: meta.s1, s2: meta.s2, s3: meta.s3,
      top_speed: meta.top, tank_pct: meta.tankPct, tank: meta.tank, wetness: meta.wetness ?? null, samples: meta.samples, file_path, driven_at: new Date(meta.at).toISOString(),
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) return { ok: false, error: error.message };
    return { ok: true, replaced: await this.dropSlower(meta, file_path).catch(e => { this.log('dropSlower', e.message); return []; }) };
  }

  // Die neue Runde ersetzt eigene, langsamere geteilte Runden auf derselben Strecke im selben Auto.
  // Nass und trocken bleiben getrennt, ohne Angabe gilt trocken.
  // Gefragt wird der Server: er kennt auch Laps, die lokal schon aufgeräumt sind.
  async dropSlower(meta, keepId) {
    const { data, error } = await this.db.from('training_laps').select('id, wetness')
      .eq('user_id', this.user.id).eq('track', meta.track).in('vehicle', [...new Set([meta.model, meta.vehicle].filter(Boolean))]).gt('lap_time', meta.time);
    if (error) throw new Error(error.message);
    const gone = [], wet = l => Number(l.wetness) > 0.1;
    for (const { id, wetness } of data || []) {
      if (id === keepId || wet({ wetness }) !== wet(meta)) continue;
      const lapId = id.slice(id.indexOf('/') + 1).replace('.json.gz', '');
      if ((await this.unshareLap(lapId)).ok) gone.push(lapId);
    }
    return gone;
  }

  // Geteilte Lap ins gemeinsame Streckenmodell einrechnen. `laps` dient als Versionsnummer:
  // hat gleichzeitig jemand anderes gespeichert, wird einmal neu gelesen.
  // Offizielle Kurvennummern (null = gerade nicht abrufbar). Ohne Anmeldung liefert die
  // Datenbank eine leere Liste; das darf den lokalen Stand nicht löschen.
  async trackTurnStamps() {
    if (!this.user) return null;
    const { data, error } = await this.db.from('track_turns').select('track, length_m, updated_at');
    return error ? null : data;
  }

  async trackTurns(tracks) {
    const { data, error } = await this.db.from('track_turns').select('track, length_m, turns, updated_at').in('track', tracks);
    return error ? null : data;
  }

  // Gemeinsam vermessene Strecke: nur laden, wenn sie mehr Laps enthält als der lokale Stand.
  async trackBins(track, haveLaps) {
    if (!this.user) return null;
    const { data, error } = await this.db.from('track_models').select('laps, bins').eq('track', track).gt('laps', haveLaps).maybeSingle();
    return error ? null : data;
  }

  // Gemeinsame Strecke verbessern (trackshare.js): change(bins oder null) liefert die neuen Abschnitte oder null = nichts zu tun.
  // Ergebnis ist der Stand der Datenbank danach, null ohne Anmeldung.
  async improveTrack(track, change, laps = 1) {
    if (!this.user) return null;
    const table = () => this.db.from('track_models');
    for (let tries = 0; tries < 2; tries++) {
      const { data, error } = await table().select('bins, laps').eq('track', track).maybeSingle();
      if (error) throw new Error(error.message);
      const bins = change(data?.bins || null);
      if (!bins) return data?.bins || {};
      const res = data
        ? await table().update({ bins, laps: data.laps + laps, updated_at: new Date().toISOString() }).eq('track', track).eq('laps', data.laps).select('track')
        : await table().insert({ track, bins, laps }).select('track');
      if (!res.error && res.data.length) return bins;
    }
    throw new Error('nicht gespeichert: ' + track);
  }

  async unshareLap(lapId) {
    if (!this.user) return { ok: false, error: 'nicht angemeldet' };
    const file_path = `${this.user.id}/${lapId}.json.gz`;
    const { error } = await this.db.from('training_laps').delete().eq('id', file_path);
    if (error) return { ok: false, error: error.message };
    await this.db.storage.from('training-laps').remove([file_path]);
    return { ok: true };
  }

  // null = gerade nicht abrufbar (offline)
  async teamLaps(track) {
    if (!this.user) return null;
    let q = this.db.from('training_laps').select('id, user_id, driver_name, track, vehicle, lap, lap_time, s1, s2, s3, top_speed, tank_pct, tank, wetness, file_path, driven_at').order('driven_at', { ascending: false }).limit(300);
    if (track) q = q.eq('track', track);
    const { data, error } = await q;
    if (error) { this.log('teamLaps', error.message); return null; }
    return data || [];
  }

  // Für teambest.js; null = nicht abrufbar. Geteilte Runden dieser Strecke und dieses Autos, schnellste zuerst.
  async sharedLaps(track, car, own) {
    if (!this.user) return null;
    let q = this.db.from('training_laps').select('id, driver_name, lap_time, wetness, file_path, driven_at').eq('track', track).eq('vehicle', car);
    if (own) q = q.eq('user_id', this.user.id);
    const { data, error } = await q.order('lap_time').limit(100);
    if (error) { this.log('sharedLaps', error.message); return null; }
    return data || [];
  }

  // Zeitpunkt der zuletzt geteilten Runde, '' = noch keine
  async lastShared() {
    if (!this.user) return null;
    const { data, error } = await this.db.from('training_laps').select('created_at').order('created_at', { ascending: false }).limit(1);
    return error ? null : data?.[0]?.created_at || '';
  }

  async teamLapsSince(at) {
    if (!this.user) return null;
    const { data, error } = await this.db.from('training_laps').select('id, track, vehicle, lap_time, wetness, created_at').neq('user_id', this.user.id).gt('created_at', at).order('created_at').limit(200);
    if (error) { this.log('teamLapsSince', error.message); return null; }
    return data || [];
  }

  // Schnellste geteilte Runde mit diesem Automodell. undefined = keine, null = nicht abrufbar
  async fastestLap(track, model) {
    if (!this.user) return null;
    const { data, error } = await this.db.from('training_laps').select('driver_name, lap_time, file_path').eq('track', track).eq('vehicle', model).order('lap_time').limit(1);
    if (error) { this.log('fastestLap', error.message); return null; }
    return data?.[0];
  }

  async fetchLap(filePath) {
    const { data, error } = await this.db.storage.from('training-laps').download(filePath);
    if (error) throw new Error(error.message);
    return Buffer.from(await data.arrayBuffer());
  }

  // Reserve beim letzten Stopp (Laps), derselbe Wert wie in Pitwall. Sofort zeigen, bei Ablehnung zurück.
  async saveReserve(v) {
    if (!this.team || !this.teamsEdit || !this.isMember() || ![0, 1, 2].includes(v)) return false;
    const id = this.team.id, before = this.team.refuel_reserve_laps;
    this.team = { ...this.team, refuel_reserve_laps: v }; this.emit();
    const ok = await this.write('Reserve', () => this.db.from('team_event_teams').update({ refuel_reserve_laps: v }).eq('id', id));
    if (!ok && this.online && this.team?.id === id) { this.team = { ...this.team, refuel_reserve_laps: before }; this.emit(); }
    return ok;
  }

  async saveCarNumber(num) {
    if (!this.team) return;
    const id = this.team.id;
    await this.write('Startnummer', () => this.db.from('team_event_teams').update({ car_number: num || null }).eq('id', id));
  }
}

module.exports = { Sync, SUPABASE_URL, P, isNetworkError };
