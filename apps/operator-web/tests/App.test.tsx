// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import {
  OperatorRuntime,
  type OperatorAuth,
  type MfaFactor,
} from "../src/OperatorRuntime";

// T-122b: jsdom does not load Vite CSS. Mirror only the desktop visibility rules;
// real responsive/theme geometry and axe run in the unchanged browser harness.
beforeAll(()=>{const style=document.createElement('style');style.textContent='.operator-mobile-navigation,.operator-mobile-top,.operator-band{display:none}';document.head.append(style);});
// Wire names follow read_operator_*_v1 in migration 032, not the visual mockup.
const organization = {
  organization_id: "30000000-0000-4000-8000-000000000001",
  name: "Werkstatt",
  status: "active",
  created_at: "2026-09-01T10:00:00Z",
  row_version: 3, work_mode_enabled: false, branding_set: false, first_administrator_signed_in: false, monthly_usage: {months:[{month:'2026-10',people:8},{month:'2026-09',people:3},{month:'2026-08',people:2},{month:'2026-07',people:2}],average:2.3},
  administrators: 1,
  location_managers: 0,
  employees: 8,
  active_now: 4,
  last_tap: "2026-09-23T09:00:00Z",
  tags: 5,
  active_assignments: 4,
  open_invitations: 1,
  package_usage: {package_size:10,active_access_count:12,current_month:"2026-10",current_month_peak:14,previous_month:"2026-09",previous_month_peak:9},
};
const overview = {
  status: "succeeded",
  organizations: [organization],
  totals: {
    organizations: 1,
    administrators: 1,
    location_managers: 0,
    employees: 8,
    active_now: 4,
    taps_today: 20,
  },
};
class Auth implements OperatorAuth {
  token: string | null = null;
  factor: MfaFactor = {
    factorId: "factor",
    qrCode: "data:image/svg+xml,%3Csvg/%3E",
    secret: "SYNTHETICTOTP",
  };
  signIn = vi.fn(async () => {
    this.token = "aal1";
  });
  signOut = vi.fn(async () => {
    this.token = null;
  });
  getAccessToken = vi.fn(async () => this.token);
  prepareMfa = vi.fn(async () => this.factor);
  verifyMfa = vi.fn(async () => {
    this.token = "aal2";
  });
  signedOut = () => {};
  onSignedOut(callback: () => void) {
    this.signedOut = callback;
    return () => {};
  }
}
let auth: Auth;
let runtime: OperatorRuntime;
let calls: { path: string; body: Record<string, unknown> }[];
let replies: Record<string, () => unknown>;
let now: number;
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
  localStorage.clear();
  now = Date.now();
  auth = new Auth();
  calls = [];
  replies = {
    overview: () => overview,
    "organizations/create": () => ({
      status: "succeeded",
      organization_id: organization.organization_id,
    }),
    "organizations/status": () => ({
      status: "succeeded",
      organization_id: organization.organization_id,
      row_version: 4,
    }),
    audit: () => ({
      status: "succeeded",
      events: [
        {
          id: "51",
          organization_id: organization.organization_id,
          action: "organization_created",
          reason: null,
          created_at: "2026-09-23T09:00:00Z",
          actor: "operator",
          branding_change:null,package_size_before:null,package_size_after:10,
        },
      ],
      next_before: "51",
    }),
    health: () => ({
      status: "succeeded",
      sun_keys_configured: false,
      database_bytes: 1048576,
      last_archived_at: "2026-09-23T09:00:00Z",
      last_base_at: null,
      version: "abcdef0",
    }),
  };
  runtime = new OperatorRuntime(
    auth,
    sessionStorage,
    async (input, init) => {
      const path = String(input).replace("/v1/operator/", "");
      if (path === 'health' && new Headers(init?.headers).get('accept') !== 'application/vnd.taptime.operator.v8+json') throw new Error('Missing SUN health projection');
      if (path === 'overview' && new Headers(init?.headers).get('accept') !== 'application/vnd.taptime.operator.v7+json') {
        const {first_administrator_signed_in, ...legacy} = organization;
        return response({...overview,organizations:[legacy]});
      }
      calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
      if (path === "session")
        return response({
          status: auth.token === "aal2" ? "active" : "mfa_required",
          aal: auth.token,
        });
      const result = await replies[path]!();
      return result instanceof Response ? result : response(result);
    },
    () => now,
  );
});
afterEach(() => {
  cleanup();
  runtime.dispose();
  vi.useRealTimers();
});
async function login() {
  render(<App runtime={runtime} />);
  await screen.findByLabelText("E-Mail");
  fireEvent.change(screen.getByLabelText("E-Mail"), {
    target: { value: "operator@example.test" },
  });
  fireEvent.change(screen.getByLabelText("Passwort"), {
    target: { value: "test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Anmelden" }));
  await screen.findByLabelText("Code aus der Authenticator-App");
}
async function ready() {
  await login();
  fireEvent.change(screen.getByLabelText("Code aus der Authenticator-App"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));
  await screen.findByText("Werkstatt");
}
async function create() {
  fireEvent.click(screen.getByRole("button", { name: "Betrieb anlegen" }));
  fireEvent.change(screen.getByLabelText("Name des Betriebs"), {
    target: { value: "Neuer Betrieb" },
  });
  fireEvent.change(screen.getByLabelText("Name des ersten Administrators"), {target:{value:"Erika Beispiel"}});
  fireEvent.change(screen.getByLabelText("E-Mail des ersten Administrators"), {
    target: { value: "new@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Anlegen und einladen" }));
}
it("requires server aal2 before loading any business data; first-time TOTP has QR and manual key", async () => {
  await login();
  expect(screen.getByText("SYNTHETICTOTP")).toBeVisible();
  expect(
    screen.getByAltText("QR-Code für die Authenticator-App"),
  ).toBeVisible();
  expect(calls.every((c) => c.path === "session")).toBe(true);
  expect(screen.queryByText("Werkstatt")).not.toBeInTheDocument();
  auth.verifyMfa.mockImplementation(async () => {});
  fireEvent.change(screen.getByLabelText("Code aus der Authenticator-App"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));
  await waitFor(() => expect(auth.verifyMfa).toHaveBeenCalled());
  expect(calls.every((c) => c.path === "session")).toBe(true);
});
it("existing verified factor asks for a code without enrolling or exposing a key", async () => {
  auth.factor = { factorId: "verified" };
  await login();
  expect(
    screen.queryByAltText("QR-Code für die Authenticator-App"),
  ).not.toBeInTheDocument();
});
it("loads truthful totals, Berlin time, paginated audit and health including missing evidence", async () => {
  await ready();
  expect(screen.getByText("20")).toBeVisible();
  expect(screen.getByText(/23.09.2026.*11:00/)).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Protokoll" }));
  await screen.findByText("Betrieb angelegt");
  replies.audit = () => ({
    status: "succeeded",
    events: [],
    next_before: null,
  });
  fireEvent.click(screen.getByRole("button", { name: "Ältere Ereignisse" }));
  await waitFor(() =>
    expect(calls.filter((c) => c.path === "audit").at(-1)?.body.before).toBe(
      "51",
    ),
  );
  await screen.findByText("Keine weiteren Ereignisse.");
  fireEvent.click(screen.getByRole("link", { name: "Betriebszustand" }));
  await screen.findByText("abcdef0");
  expect(screen.getByText("fehlen")).toBeVisible();
  expect(screen.getByText("Noch kein Nachweis")).toBeVisible();
});
it("confirms creation honestly and keeps one commandId across retry after lost reply", async () => {
  await ready();
  replies["organizations/create"] = () => {
    throw new Error("offline");
  };
  await create();
  await screen.findByText(/Dienst ist nicht erreichbar/);
  const first = calls.find((c) => c.path === "organizations/create")!.body;
  replies["organizations/create"] = () => ({
    status: "succeeded",
    organization_id: organization.organization_id,
  });
  fireEvent.click(screen.getByRole("button", { name: "Anlegen und einladen" }));
  await screen.findByText(
    /Betrieb angelegt. Das Administratorkonto ist zugeordnet/,
  );
  expect(
    calls.filter((c) => c.path === "organizations/create").at(-1)!.body,
  ).toEqual(first);
});
it.each([
  ["identity_unavailable", "bereits einem Zugang"],
  ["invitation_delivery_failed", "Einladung konnte nicht zugestellt"],
  ["invitation_needs_attention", "Einladung muss geprüft"],
])("explains %s and retains inputs", async (code, text) => {
  await ready();
  replies["organizations/create"] = () => response({ error: { code } }, 409);
  await create();
  await screen.findByText(new RegExp(text));
  expect(screen.getByLabelText("E-Mail des ersten Administrators")).toHaveValue(
    "new@example.test",
  );
});
it.each(["active", "paused"])(
  "confirms %s transition with reason and expected version; conflict requests reload",
  async (status) => {
    replies.overview = () => ({
      ...overview,
      organizations: [{ ...organization, status }],
    });
    await ready();
    const action = status === "active" ? "Pausieren" : "Fortsetzen";
    fireEvent.click(screen.getByRole("button", { name: action }));
    fireEvent.change(screen.getByLabelText("Grund"), {
      target: { value: "Vereinbarung" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Weiter zur Bestätigung" }),
    );
    expect(calls.some((c) => c.path === "organizations/status")).toBe(false);
    replies["organizations/status"] = () =>
      response({ error: { code: "conflict" } }, 409);
    fireEvent.click(
      screen.getByRole("button", { name: `${action} bestätigen` }),
    );
    await screen.findByText("Ansicht veraltet, bitte neu laden.");
    expect(
      calls.find((c) => c.path === "organizations/status")!.body,
    ).toMatchObject({
      rowVersion: 3,
      reason: "Vereinbarung",
      status: status === "active" ? "paused" : "active",
    });
  },
);
it("expires at 30 minutes even if next input arrives after browser sleep; late data cannot return", async () => {
  await ready();
  now += 30 * 60 * 1000;
  fireEvent.keyDown(window, { key: "Tab" });
  await screen.findByLabelText("E-Mail");
  expect(screen.queryByText("Werkstatt")).not.toBeInTheDocument();
  expect(auth.signOut).toHaveBeenCalled();
});
it("retains inactivity deadline on reload and rejects old persisted sessions", async () => {
  await ready();
  runtime.dispose();
  cleanup();
  now += 31 * 60 * 1000;
  const next = new OperatorRuntime(
    auth,
    sessionStorage,
    async () => response(overview),
    () => now,
  );
  runtime = next;
  render(<App runtime={next} />);
  await screen.findByLabelText("E-Mail");
  expect(screen.queryByText("Werkstatt")).not.toBeInTheDocument();
});
it("clears privileged content on forbidden or expired responses and drops pending response after logout", async () => {
  await ready();
  let resolve!: (v: unknown) => void;
  replies.health = () =>
    new Promise((r) => {
      resolve = r;
    });
  fireEvent.click(screen.getByRole("link", { name: "Betriebszustand" }));
  await waitFor(() => expect(resolve).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "Abmelden" }));
  await screen.findByLabelText("E-Mail");
  await act(async () =>
    resolve({
      status: "succeeded",
      sun_keys_configured: false,
      database_bytes: 1,
      last_archived_at: null,
      last_base_at: null,
      version: "private-version",
    }),
  );
  expect(screen.queryByText("private-version")).not.toBeInTheDocument();
});
it.each(["unauthorized", "forbidden", "mfa_required"])(
  "closes business views after %s from a route",
  async (code) => {
    await ready();
    replies.health = () => {
      if (code === "mfa_required") auth.token = "aal1";
      return response({ error: { code } }, 403);
    };
    fireEvent.click(screen.getByRole("link", { name: "Betriebszustand" }));
    await waitFor(() =>
      expect(screen.queryByText("Werkstatt")).not.toBeInTheDocument(),
    );
    await screen.findByLabelText(
      code === "mfa_required" ? "Code aus der Authenticator-App" : "E-Mail",
    );
    expect(
      screen.queryByRole("link", { name: "Übersicht" }),
    ).not.toBeInTheDocument();
  },
);
it("axe reports no violations on login, MFA, overview and create panel", async () => {
  render(<App runtime={runtime} />);
  await screen.findByLabelText("E-Mail");
  const check = async () =>
    expect(
      (
        await axe.run(document.body, {
          rules: { "color-contrast": { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  await check();
  cleanup();
  runtime.dispose();
  await login();
  await check();
  fireEvent.change(screen.getByLabelText("Code aus der Authenticator-App"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));
  await screen.findByText("Werkstatt");
  await check();
  fireEvent.click(screen.getByRole("button", { name: "Betrieb anlegen" }));
  await check();
});

it.each(["active", "paused"])(
  "completes %s status change and refreshes the overview",
  async (status) => {
    let changed = false;
    const nextStatus = status === "active" ? "paused" : "active";
    replies.overview = () => ({
      ...overview,
      organizations: [
        {
          ...organization,
          status: changed ? nextStatus : status,
          row_version: changed ? 4 : 3,
        },
      ],
    });
    replies["organizations/status"] = () => {
      changed = true;
      return {
        status: "succeeded",
        organization_id: organization.organization_id,
        row_version: 4,
      };
    };
    await ready();
    const action = status === "active" ? "Pausieren" : "Fortsetzen";
    fireEvent.click(screen.getByRole("button", { name: action }));
    fireEvent.change(screen.getByLabelText("Grund"), {
      target: { value: "Vereinbarung" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Weiter zur Bestätigung" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: `${action} bestätigen` }),
    );
    await screen.findByText(
      status === "active" ? "Betrieb pausiert." : "Betrieb fortgesetzt.",
    );
    await screen.findByRole("button", {
      name: status === "active" ? "Fortsetzen" : "Pausieren",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  },
);

it('T101 login and MFA expose their existing required fields without auth calls',async()=>{
 render(<App runtime={runtime}/>);await screen.findByLabelText('E-Mail');
 fireEvent.click(screen.getByRole('button',{name:'Anmelden'}));
 expect(auth.signIn).not.toHaveBeenCalled();expect(screen.getByLabelText('E-Mail')).toHaveAttribute('aria-invalid','true');expect(screen.getByLabelText('E-Mail')).toHaveFocus();
 fireEvent.change(screen.getByLabelText('E-Mail'),{target:{value:'operator@example.test'}});fireEvent.change(screen.getByLabelText('Passwort'),{target:{value:'secret'}});
 expect(screen.getByLabelText('E-Mail')).not.toHaveAttribute('aria-invalid');expect(screen.getByLabelText('Passwort')).not.toHaveAttribute('aria-invalid');
 fireEvent.click(screen.getByRole('button',{name:'Anmelden'}));await screen.findByLabelText('Code aus der Authenticator-App');
 fireEvent.click(screen.getByRole('button',{name:/Bestätigen|bestätigen/}));expect(auth.verifyMfa).not.toHaveBeenCalled();
 const code=screen.getByLabelText('Code aus der Authenticator-App');expect(code).toHaveAttribute('aria-invalid','true');expect(code).toHaveFocus();fireEvent.change(code,{target:{value:'123456'}});expect(code).not.toHaveAttribute('aria-invalid');
});
it.each(['create','pause','resume'])('T101 business %s locates missing inputs before any mutation',async mode=>{
 if(mode==='resume')replies.overview=()=>({...overview,organizations:[{...organization,status:'paused'}]});
 await ready();fireEvent.click(screen.getByRole('button',{name:mode==='create'?'Betrieb anlegen':mode==='pause'?'Pausieren':'Fortsetzen'}));
 const button=screen.getByRole('button',{name:mode==='create'?'Anlegen und einladen':'Weiter zur Bestätigung'});expect(button).not.toBeDisabled();fireEvent.click(button);
 expect(calls.some(call=>call.path.startsWith('organizations/'))).toBe(false);
 const fields=Array.from(button.closest('form')!.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('[required]'));
 expect(fields[0]).toHaveFocus();
 for(const field of fields){expect(field).toHaveAttribute('aria-invalid','true');expect(document.getElementById(field.getAttribute('aria-describedby')!)).toHaveAttribute('role','alert');fireEvent.change(field,{target:{value:field.type==='email'?'admin@example.test':'Prüfung'}});expect(field).not.toHaveAttribute('aria-invalid');}
});

it('T075 shows usage and both month peaks, changes or clears the package with a reason',async()=>{
  replies['organizations/package']=()=>({status:'succeeded',organization_id:organization.organization_id,row_version:4});
  await ready();expect(screen.getByText('12 Zugänge, Paket 10')).toBeVisible();expect(screen.getByText('Paket überschritten')).toBeVisible();
  expect(screen.getByText('Höchstwert 2026-10: 14')).toBeVisible();expect(screen.getByText('Höchstwert 2026-09: 9')).toBeVisible();
  expect(screen.getByText('Dreimonatsdurchschnitt: 2,3')).toBeVisible();
  expect(screen.getByText('2026-10: 8')).toBeVisible();
  fireEvent.click(within(screen.queryByRole('dialog') ?? document.body).getByRole('button',{name:'Paket ändern'}));
  fireEvent.change(screen.getByLabelText('Paketgröße: Anzahl Zugänge (optional)'),{target:{value:''}});
  fireEvent.click(within(screen.queryByRole('dialog') ?? document.body).getByRole('button',{name:'Paket ändern'}));
  expect(calls.some(c=>c.path==='organizations/package')).toBe(false);
  expect(screen.getByText('Bitte Grund eingeben.')).toBeVisible();
  fireEvent.change(screen.getByLabelText(/^Grund(?: der Änderung \(Pflicht\))?$/),{target:{value:'Paket entfernen'}});
  fireEvent.click(within(screen.queryByRole('dialog') ?? document.body).getByRole('button',{name:'Paket ändern'}));
  await screen.findByText('Paket geändert.');
  expect(calls.find(c=>c.path==='organizations/package')?.body).toMatchObject({packageSize:null,reason:'Paket entfernen',rowVersion:3});
});
it('T075 creates a package, rejects fractional or nonpositive sizes at the field and does not mark unconfigured packages',async()=>{
  replies.overview=()=>({...overview,organizations:[{...organization,package_usage:{...organization.package_usage,package_size:null}}]});
  await ready();expect(screen.queryByText('Paket überschritten')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Betrieb anlegen'}));
  fireEvent.change(screen.getByLabelText('Name des Betriebs'),{target:{value:'Paketbetrieb'}});
  fireEvent.change(screen.getByLabelText('Name des ersten Administrators'),{target:{value:'Erika Beispiel'}});
  fireEvent.change(screen.getByLabelText('E-Mail des ersten Administrators'),{target:{value:'new@example.test'}});
  for(const value of ['0','1.5']){
    fireEvent.change(screen.getByLabelText('Paketgröße: Anzahl Zugänge (optional)'),{target:{value}});
    fireEvent.click(screen.getByRole('button',{name:'Anlegen und einladen'}));
    expect(calls.some(c=>c.path==='organizations/create')).toBe(false);
    expect(screen.getByLabelText('Paketgröße: Anzahl Zugänge (optional)')).toHaveAttribute('aria-invalid','true');
  }
  fireEvent.change(screen.getByLabelText('Paketgröße: Anzahl Zugänge (optional)'),{target:{value:'10'}});
  fireEvent.click(screen.getByRole('button',{name:'Anlegen und einladen'}));
  await screen.findByText('Betrieb angelegt. Das Administratorkonto ist zugeordnet.');
  expect(calls.find(c=>c.path==='organizations/create')?.body.packageSize).toBe(10);
});

it('T106 rejects an invisible operator reason at its field without sending',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'Pausieren'}));
 fireEvent.change(screen.getByLabelText(/^Grund(?: der Änderung \(Pflicht\))?$/),{target:{value:'\u0001\u0085\u200b'}});
 fireEvent.click(screen.getByRole('button',{name:'Weiter zur Bestätigung'}));
 expect(screen.getByLabelText(/^Grund(?: der Änderung \(Pflicht\))?$/)).toHaveAttribute('aria-invalid','true');
 expect(calls.some(c=>c.path==='organizations/status')).toBe(false);
});

it('T107 requires the administrator name and prevents closing a pending creation',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'Betrieb anlegen'}));
 fireEvent.change(screen.getByLabelText('Name des Betriebs'),{target:{value:'Beispielbetrieb'}});
 fireEvent.change(screen.getByLabelText('E-Mail des ersten Administrators'),{target:{value:'admin@example.invalid'}});
 fireEvent.click(screen.getByRole('button',{name:'Anlegen und einladen'}));
 expect(calls.filter(c=>c.path==='organizations/create')).toHaveLength(0);
 fireEvent.change(screen.getByLabelText('Name des ersten Administrators'),{target:{value:'Erika Beispiel'}});
 let finish!:(value:unknown)=>void;replies['organizations/create']=()=>new Promise(resolve=>{finish=resolve;});
 fireEvent.click(screen.getByRole('button',{name:'Anlegen und einladen'}));
 await waitFor(()=>expect(calls.find(c=>c.path==='organizations/create')?.body).toMatchObject({administratorName:'Erika Beispiel'}));
 expect(screen.getByRole('button',{name:'Schließen'})).toBeDisabled();
 fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeDefined();
 await act(async()=>finish({status:'succeeded',organization_id:organization.organization_id}));
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 expect(screen.getByText('Betrieb angelegt. Das Administratorkonto ist zugeordnet.')).toBeDefined();
});

it('T122b puts navigation and theme in the sidebar, with the page action in its header',async()=>{
  await ready();
  const container=document.body;
  expect(container.querySelector('.operator-sidebar nav')).not.toBeNull();
  expect(container.querySelector('.operator-sidebar .theme-switch')).not.toBeNull();
  expect(within(container.querySelector('.workspace-header') as HTMLElement).getByRole('button',{name:'Betrieb anlegen'})).toBeVisible();
  expect(screen.getByRole('button',{name:'Alle Bereiche aktualisieren'})).toHaveAttribute('title','Alle Bereiche aktualisieren');
  expect(screen.getByRole('contentinfo')).toHaveTextContent('Deutsche Ortszeit');
});

it('T156 rejects an invalid usage projection and still checks the previous overview fields',async()=>{
  const {overviewResultV5} = await import('../src/contracts');
  const {first_administrator_signed_in, ...v5} = organization;
  expect(()=>overviewResultV5({...overview,organizations:[v5]})).not.toThrow();
  for (const patch of [{monthly_usage:null},{branding_set:'true'},{extra:1}]) {
    expect(()=>overviewResultV5({...overview,organizations:[{...v5,...patch}]})).toThrow();
  }
});

it('T173 shows the action only for the unsigned first administrator and confirms for that organization',async()=>{
  replies.overview=()=>({...overview,organizations:[organization,{...organization,organization_id:'other',name:'Anderer Betrieb',first_administrator_signed_in:true}]});
  await ready();
  expect(screen.getByRole('columnheader',{name:'Erster Admin'})).toBeInTheDocument();
  expect(screen.getByText('angemeldet').closest('tr')).toHaveTextContent('Anderer Betrieb');
  expect(within(screen.getByText('angemeldet').closest('tr')!).queryByRole('button',{name:'Einladung erneut senden'})).toBeNull();
  const row=screen.getByText('noch nicht angemeldet').closest('tr')!;
  const path='organizations/administrator-invitation/resend';
  replies[path]=()=>({status:'succeeded'});
  fireEvent.click(within(row).getByRole('button',{name:'Einladung erneut senden'}));
  const panel=screen.getByRole('dialog',{name:/Einladung erneut senden.*Werkstatt/});
  expect(within(panel).getByText('Der Link in der Einladung gilt eine Stunde.')).toBeVisible();
  expect(calls.some(call=>call.path===path)).toBe(false);
  fireEvent.click(within(panel).getByRole('button',{name:'Versand bestätigen'}));
  await screen.findByText('Einladung verschickt.');
  expect(calls.find(call=>call.path===path)?.body).toEqual({commandId:expect.stringMatching(/^[0-9a-f-]{36}$/),organizationId:organization.organization_id});
});
it.each([
  ['invitation_already_accepted',200,'Bereits angemeldet. Bitte „Passwort vergessen“ nutzen.'],
  ['invitation_rate_limited',429,'Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden. Bitte versuchen Sie es später erneut.'],
  ['invitation_needs_attention',503,'Die Einladung muss geprüft werden. Bitte prüfen Sie den Einladungsversand, bevor Sie den Versuch wiederholen.'],
  ['invitation_service_unavailable',503,'Der Einladungsdienst ist nicht erreichbar. Ihre Eingaben bleiben erhalten. Bitte versuchen Sie es erneut.'],
  ['account_creation_not_configured',503,'Der Einladungsversand ist noch nicht eingerichtet. Bitte lassen Sie die Einrichtung prüfen.'],
  ['command_id_conflict',409,'Der Versuch passt nicht mehr zu diesen Eingaben. Bitte schließen Sie den Bereich und beginnen Sie erneut.'],
  ['invalid_request',400,'Die Angaben konnten nicht verarbeitet werden. Bitte prüfen Sie Ihre Eingaben.'],
  ['unknown',503,'Erneutes Senden ist derzeit nicht erreichbar.'],
] as const)('T173 explains the resend result %s',async(status,http,message)=>{
  replies['organizations/administrator-invitation/resend']=()=>response(http===200?{status}:{error:{code:status}},http);
  await ready();
  fireEvent.click(screen.getByRole('button',{name:'Einladung erneut senden'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Versand bestätigen'}));
  expect(await screen.findByText(message)).toBeVisible();
});
it('T173 validates the sign-in flag and the exact resend response',async()=>{
  const {overviewResultV6,resendResult}=await import('../src/contracts');
  for(const flag of [null,undefined,'true',1]) expect(()=>overviewResultV6({...overview,organizations:[{...organization,first_administrator_signed_in:flag}]})).toThrow();
  for(const result of [{status:'reserved'},{status:'succeeded',subject:'private'}]) expect(()=>resendResult(result)).toThrow();
});

it('T173 closes a revoked operator session on a forbidden resend',async()=>{
  replies['organizations/administrator-invitation/resend']=()=>response({error:{code:'forbidden'}},403);
  await ready();
  fireEvent.click(screen.getByRole('button',{name:'Einladung erneut senden'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Versand bestätigen'}));
  expect(await screen.findByText('Die Sitzung ist beendet. Bitte melden Sie sich erneut an.')).toBeVisible();
  expect(auth.signOut).toHaveBeenCalled();
});

it('displays configured SUN keys in operator health', async () => {
  await ready();
  replies.health = () => ({status:'succeeded',database_bytes:42,last_archived_at:null,last_base_at:null,
    version:null,sun_keys_configured:true});
  fireEvent.click(screen.getByRole('link',{name:'Betriebszustand'}));
  expect(await screen.findByText('vorhanden')).toBeVisible();
  expect(screen.getByText('SUN-Schlüssel')).toBeVisible();
});

it('offers a reload after a rendering failure without showing the error details', () => {
  const snapshot = vi.spyOn(runtime, 'getSnapshot').mockImplementation(() => { throw new Error('private detail'); });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<App runtime={runtime} />);
    const alert = screen.getByRole('alert');
    expect(alert).not.toHaveTextContent('private detail');
    expect(within(alert).getByRole('button', {name:'Neu laden'})).toBeEnabled();
  } finally {
    snapshot.mockRestore();
    log.mockRestore();
  }
});
