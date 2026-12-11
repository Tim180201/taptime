const click = name => async p => p.getByRole('button', { name, exact: true }).first().click();
const tab = name => async p => p.getByRole('tab', { name, exact: true }).click();
const accessTab = tab('Zugänge');
export const personPath = '/beschaeftigte/70000000-0000-4000-8000-000000000001?monat=2026-09';
const scenario = (id, path, wait, steps = [], variant = id) => ({id,path,wait,steps,variant});
export const adminScenarios = [
  ...['t105-admin', 't105-manager'].flatMap(variant => [
    scenario(variant + '-times', '/beschaeftigte', '.employees-view', [], variant),
    scenario(variant + '-access', '/beschaeftigte', '.employees-view', [accessTab], variant),
    scenario(variant + '-active-only', '/beschaeftigte', '.employees-view', [accessTab, async p => {
      const table = p.getByRole('table', { name: 'Zugänge', exact: true });
      await table.getByText('Alexandra Beispiel', { exact: true }).waitFor();
      if (await table.getByText('Erika Ausgeschieden', { exact: true }).count()) throw new Error('Revoked access belongs in the archive');
      if (await p.getByRole('group', {name:'Zugangsfilter'}).count()) throw new Error('Access filters must be absent');
      await p.getByRole('link', {name:'Ehemalige im Archiv'}).waitFor();
    }], variant),
  ]),
  scenario('t105-lead-role', '/beschaeftigte', '.employees-view', [accessTab, async p => {
    await p.getByRole('row').filter({ hasText: 'Claudia Standortleitung' }).getByRole('button', { name: 'Rolle ändern' }).click();
    await p.getByRole('dialog').getByRole('link', { name: 'Verwaltete Standorte zuweisen' }).waitFor();
  }], 't105-admin'),
  ...[1,2,3,4,5,6].map(step=>scenario(`t110-next-${step}`,'/uebersicht','.next-step')),
  scenario('t110-role','/beschaeftigte','.employees-view',[accessTab]),
  scenario('t110-review-context','/pruefungen','.review-case'),
  ...['warning','exceeded','manager','employee'].map(kind=>scenario(`quota-${kind}`,'/kunden','.customers-view table',[],`quota-${kind}`)),
  scenario('quota-edit','/kunden','.customers-view table',[async p=>p.getByRole('button',{name:/Werkstatt am Park/}).click(),click('Ändern')],'quota-warning'),
  scenario('quota-notice-view','/uebersicht','.quota-notice',[click('Ansehen')],'quota-warning'),
  ...['admin','manager','employee'].flatMap(role=>[
    scenario(`customers-${role}`,'/kunden','.customers-view table',[],`customers-${role}`),
    scenario(`customers-${role}-detail`,'/kunden','.customers-view table',[async p=>p.getByRole('button',{name:/Werkstatt am Park/}).click()],`customers-${role}`),
  ]),
  scenario('customers-empty','/kunden','.customers-view .empty'),
  scenario('customers-error','/kunden','.customers-view [role="alert"]'),
  ...['login','login-error','forgot-password','signing-in'].map(id=>scenario(id,'/','h1')),
  ...['recovery','recovery-employee','recovery-standortleitung','recovery-administrator','recovery-busy','paused','forbidden','unavailable','loading'].map(id=>scenario(id,'/','main')),
  scenario('configuration','/','h1'),
  ...['welcome','welcome-invalid','welcome-unavailable'].map(id=>scenario(id,'/willkommen','main')),
  ...['welcome-success','welcome-error','welcome-busy'].map(id=>scenario(id,'/willkommen','form',[
    async p=>p.getByLabel('Neues Passwort').fill('synthetic example password'), click('Passwort setzen')
  ])),
  scenario('password-reset-success','/passwort-neu','form',[async p=>p.getByLabel('Neues Passwort',{exact:true}).fill('synthetic example password'), click('Passwort ändern')]),
  scenario('recovery-success','/','h1'),
  scenario('overview','/uebersicht','.metric-card'),
  ...['notice-saved','notice-location','notice-info'].map(id=>scenario(id,'/uebersicht','.notice')),
  { ...scenario('more','/uebersicht','.metric-card',[click('Mehr')], 'overview'), mobileOnly: true },
  { ...scenario('employee-more','/meine-zeiten?monat=2026-09','.calendar-grid',[click('Mehr')], 'employee-calendar'), mobileOnly: true },
  scenario('five-areas','/uebersicht','.metric-card'),
  scenario('employees','/beschaeftigte','.employees-view'),
  scenario('departed','/beschaeftigte','.employees-view',[async p=>{
    await p.getByRole('heading',{name:'Ehemalige · Zeiten in diesem Monat',exact:true}).waitFor();
    await p.getByRole('link',{name:'Erika Ausgeschieden'}).waitFor();
  }]),
  ...['running','long'].map(kind=>scenario('employee-revoke-'+kind,'/beschaeftigte','.employees-view',[accessTab,click('Zugang entziehen'),async p=>{
    const dialog=p.getByRole('alertdialog');
    await dialog.getByRole('link',{name:'Zur Personenansicht'}).waitFor();
    if(kind==='long') {
      await dialog.getByText(/Diese Zeit läuft seit .*Bitte zuerst in der Personenansicht mit passender Endzeit beenden, dann den Zugang entziehen/).waitFor();
      if(!await dialog.getByRole('button',{name:'Zugang entziehen',exact:true}).isDisabled()) throw new Error('Overdue revocation must be disabled');
    } else {
      await dialog.getByText(/Läuft gerade eine Zeit, wird sie jetzt beendet: Werkstatt am Beispielweg/).waitFor();
      if(!await dialog.getByRole('button',{name:'Zugang entziehen',exact:true}).isEnabled()) throw new Error('Valid automatic stop must be enabled');
    }
  }])),
  scenario('employee-tools','/beschaeftigte','.employees-view',[accessTab]),
  scenario('employee-role','/beschaeftigte','.employees-view',[accessTab,click('Rolle ändern')]),
  scenario('employee-revoke','/beschaeftigte','.employees-view',[accessTab,click('Zugang entziehen')]),
  scenario('invitation','/beschaeftigte','.employees-view',[click('+ Mitarbeiter einladen')]),
  scenario('invitation-location','/beschaeftigte','.employees-view',[click('+ Mitarbeiter einladen')]),
  ...['error','busy'].map(state=>scenario('invitation-'+state,'/beschaeftigte','.employees-view',[
    click('+ Mitarbeiter einladen'), async p=>p.getByLabel('Name',{exact:true}).fill('Alexandra Beispiel'),
    async p=>p.getByLabel('E-Mail',{exact:true}).fill('person@example.invalid'),
    async p=>p.getByLabel('Hauptarbeitsstandort').selectOption('31000000-0000-4000-8000-000000000001'),
    click('Einladung senden'), async p=>p.locator(state==='error' ? '[role="alert"]' : 'button:disabled').first().waitFor(),
  ])),
  ...['empty','section-error','section-loading'].map(id=>scenario(id,'/beschaeftigte','main')),
  scenario('manager','/beschaeftigte','.employees-view'),
  scenario('manager-reviews','/pruefungen','.review-case'),
  ...['Ende nachtragen','Zeit ändern','So lassen'].map((name,i)=>scenario('manager-review-form-'+i,'/pruefungen','.review-case',[click(name)])),
  scenario('manager-review-confirm','/pruefungen','[role="alertdialog"]'),
  scenario('manager-person',personPath,'.calendar-grid'),
  scenario('manager-time-add',personPath,'.calendar-grid',[click('Zeit hinzufügen')]),
  scenario('manager-time-correct',personPath,'.calendar-grid',[click('Ändern')]),
  scenario('manager-time-stop',personPath,'.calendar-grid',[click('Beenden')]),
  scenario('manager-own-stop','/meine-zeiten?monat=2026-09','.calendar-grid',[click('Beenden')]),
  scenario('manager-comment','/meine-zeiten?monat=2026-09','.calendar-grid',[click('Kommentar schreiben')]),
  scenario('reviews','/pruefungen','.review-case'),
  scenario('review-location','/pruefungen','.review-case',[async p=>p.getByText(/durfte am .* am Standort von .* keine Zeit erfassen/).waitFor()]),
  ...['Ende nachtragen','Zeit ändern','So lassen'].map((name,i)=>scenario('review-form-'+i,'/pruefungen','.review-case',[click(name)])),
  scenario('review-confirm','/pruefungen','[role="alertdialog"]'),
  scenario('setup-locations','/einrichtung','.setup-tabs',[tab('Standorte')]),
  scenario('setup-targets','/einrichtung','.setup-tabs',[tab('Kunden und Projekte')]),
  scenario('setup-targets-locations','/einrichtung','.setup-tabs',[tab('Kunden und Projekte'),click('+ Projekt'),
    async p=>p.locator('form').filter({has:p.getByRole('button',{name:'Projekt anlegen',exact:true})})
      .getByRole('combobox').selectOption('31000000-0000-4000-8000-000000000002'),
  ]),
  scenario('setup-tags','/einrichtung','.setup-tabs',[tab('Karten')]),
  scenario('tag-removal','/einrichtung','.setup-tabs',[tab('Karten'),async p=>p.getByRole('button',{name:/^Karte .+ entfernen$/}).first().click()]),
  scenario('tag-removal-confirmed','/einrichtung','.setup-tabs',[tab('Karten'),async p=>p.getByRole('button',{name:/^Karte .+ entfernen$/}).first().click(),click('Entfernen bestätigen'),async p=>p.getByText('Karte entfernt. Sie kann neu eingerichtet werden.',{exact:true}).waitFor()]),
  scenario('tag-confirm' ,'/einrichtung','[role="alertdialog"]'),
  scenario('payroll','/lohnexport','.table-scroll'),
  scenario('payroll-month','/lohnexport?monat=2026-09','.table-scroll'),
  // T-122b: corrections are exercised on the person below; payroll has no correction form.
  scenario('person',personPath,'.calendar-grid'),
  scenario('time-add',personPath,'.calendar-grid',[click('Zeit hinzufügen')]),
  scenario('time-correct',personPath,'.calendar-grid',[click('Ändern')]),
  scenario('time-stop',personPath,'.calendar-grid',[click('Beenden')]),
  ...['employee-void','manager-void','administrator-void'].flatMap(variant=>[
    {...scenario(variant,variant==='employee-void'?'/meine-zeiten?monat=2026-09':personPath,'.calendar-grid',[
      click('Zeit löschen'),async p=>p.getByLabel('Grund (freiwillig)',{exact:true}).selectOption('other'),
      async p=>p.getByLabel('Kurze Begründung').fill('Dieser Eintrag wurde versehentlich doppelt nachgetragen.'),
    ]),variant},
    {...scenario(variant+'-history',variant==='employee-void'?'/meine-zeiten?monat=2026-09':personPath,'.calendar-grid',[
      click('Zeit löschen'),async p=>p.getByLabel('Grund (freiwillig)',{exact:true}).selectOption('duplicate'),click('Löschen'),
      async p=>p.getByText(/Gelöscht am .* von Martin Beispiel/).waitFor(),
    ]),variant},
  ]),
  scenario('employee-calendar','/meine-zeiten?monat=2026-09','.calendar-grid'),
  scenario('employee-backfill','/meine-zeiten?monat=2026-09','.calendar-grid',[click('Zeit hinzufügen')]),
  scenario('employee-comment','/meine-zeiten?monat=2026-09','.calendar-grid',[click('Kommentar schreiben')]),
  scenario('manual','/manuell','fieldset'),
  scenario('manual-pending','/manuell','fieldset'),
];
export const operatorScenarios = [
  ...['login','checking','blocked','mfa-enroll','mfa-existing'].map(id=>scenario(id,'/','.auth')),
  ...['error','busy'].map(state=>scenario('login-'+state,'/','.auth',[
    async p=>p.getByLabel('E-Mail',{exact:true}).fill('operator@example.invalid'),
    async p=>p.getByLabel('Passwort',{exact:true}).fill('synthetic example password'), click('Anmelden'),
    async p=>p.getByRole(state==='error' ? 'alert' : 'status').waitFor(),
  ])),
  ...['error','busy'].map(state=>scenario('mfa-'+state,'/','.qr',[
    async p=>p.getByLabel('Code aus der Authenticator-App').fill('123456'), click('Code bestätigen'),
    async p=>p.locator(state==='error' ? '[role="alert"]' : 'button:disabled').waitFor(),
  ])),
  ...['configuration','storage-error'].map(id=>({...scenario(id,'/','.login h1'), production:true})),
  scenario('overview','/','table',[async p=>{
    const overlaps=await p.locator('.package-counts').evaluateAll(nodes=>nodes.some(node=>{
      const content=node.getBoundingClientRect();
      return [...node.closest('tr').children].filter(cell=>!cell.contains(node)).some(cell=>{
        const other=cell.getBoundingClientRect();
        return content.left<other.right && content.right>other.left && content.top<other.bottom && content.bottom>other.top;
      });
    }));
    if(overlaps) throw new Error('Package counts overlap another organization value');
  }]),
  ...['empty','error','loading'].map(id=>scenario(id,'/','main')),
  scenario('filter-empty','/','table',[async p=>p.getByLabel('Suchen').fill('Kein Treffer')]),
  scenario('create','/','table',[click('Betrieb anlegen')]),
  scenario('administrator-resend','/','table',[click('Einladung erneut senden'),
    async p=>p.getByRole('dialog').getByRole('button',{name:'Versand bestätigen'}).waitFor()]),
  scenario('package-edit','/','table',[async p=>p.getByRole('button',{name:'Paket ändern',exact:true}).first().click(),
    async p=>p.getByLabel('Grund',{exact:true}).fill('Mehr Zugänge im Betrieb')]),
  ...['error','busy'].map(state=>scenario('create-'+state,'/','table',[
    click('Betrieb anlegen'), async p=>p.getByLabel('Name des Betriebs').fill('Beispiel Gebäudereinigung'),
    async p=>p.getByLabel('Name des ersten Administrators',{exact:true}).fill('Erika Beispiel'),
    async p=>p.getByLabel('E-Mail des ersten Administrators').fill('admin@example.invalid'), click('Anlegen und einladen'),
    async p=>p.locator(state==='error' ? '[role="alert"]' : 'button:disabled').first().waitFor(),
  ])),
  ...['Pausieren','Fortsetzen'].flatMap((name,i)=>[
    scenario('status-form-'+i,'/','table',[click(name)]),
    scenario('status-confirm-'+i,'/','table',[click(name),async p=>p.getByLabel('Grund',{exact:true}).fill('Auf Wunsch des Betriebs'),click('Weiter zur Bestätigung')]),
    ...['error','busy'].map(state=>scenario('status-'+i+'-'+state,'/','table',[
      click(name),async p=>p.getByLabel('Grund',{exact:true}).fill('Auf Wunsch des Betriebs'),click('Weiter zur Bestätigung'),click(name+' bestätigen'),
      async p=>p.locator(state==='error' ? '[role="alert"]' : 'button:disabled').first().waitFor(),
    ])),
  ]),
  ...['audit','audit-empty'].map(id=>scenario(id,'/protokoll','.log, .card')),
  ...['audit','health'].flatMap(view=>['loading','error'].map(state=>scenario(view+'-'+state,view==='audit'?'/protokoll':'/betriebszustand','main',[async p=>p.getByRole(state==='error'?'alert':'status').waitFor()]))),
  ...['health','health-missing'].map(id=>scenario(id,'/betriebszustand','dl')),
];
