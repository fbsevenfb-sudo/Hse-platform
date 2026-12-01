const modules = [
  { icon: "⌕", title: "Field inspections", desc: "Prepare checklists, capture findings and track close-out.", tag: "FIELD" },
  { icon: "◈", title: "Risk assessment", desc: "Structure hazards, evaluate risk and plan controls.", tag: "RISK" },
  { icon: "▤", title: "Daily work log", desc: "Organize activities, observations and shift handovers.", tag: "DAILY" },
  { icon: "✳", title: "Incident & near miss", desc: "Record events, investigate causes and follow actions.", tag: "REPORTING" },
  { icon: "⌂", title: "HSE learning", desc: "Build competencies with guided lessons and practice.", tag: "GROWTH" },
  { icon: "▧", title: "Knowledge library", desc: "Keep trusted references, procedures and your documents.", tag: "REFERENCES" },
];

const priorities = [
  ["Set up your HSE profile", "Add your role, industry and work environment.", "START HERE"],
  ["Build your first inspection", "Choose a work area and create a practical checklist.", "NEXT STEP"],
  ["Set a weekly learning goal", "Choose one HSE competency to strengthen.", "DEVELOPMENT"],
];

export default function Home() {
  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">H</span><span>HSE<span className="muted"> / WORKSTATION</span></span></div>
        <div className="workspace-label">PERSONAL WORKSPACE</div>
        <nav>
          <a className="nav-item active" href="#"><span>▦</span> Overview</a>
          <a className="nav-item" href="#modules"><span>⌕</span> Inspections</a>
          <a className="nav-item" href="#modules"><span>◈</span> Risk management</a>
          <a className="nav-item" href="#modules"><span>▤</span> Daily work log</a>
          <a className="nav-item" href="#modules"><span>✳</span> Incidents</a>
          <a className="nav-item" href="#modules"><span>⌂</span> Learning</a>
          <a className="nav-item" href="#modules"><span>▧</span> Knowledge library</a>
        </nav>
        <div className="sidebar-bottom"><div className="status-dot" /> PERSONAL EDITION <span className="version">v0.1</span></div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div><div className="eyebrow">YOUR HSE COMMAND CENTER</div><div className="date-line">Personal HSE workspace</div></div>
          <div className="profile"><span className="avatar">H</span><span>My workspace</span></div>
        </header>

        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow green">SAFETY STARTS WITH PREPARATION</div>
            <h1>Make every workday<br/><span>safer and smarter.</span></h1>
            <p>Your personal space to manage HSE work, strengthen your skills and turn safety knowledge into practical action.</p>
            <a className="primary-btn" href="#modules">Explore your workspace <span>↗</span></a>
          </div>
          <div className="hero-graphic" aria-hidden="true">
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="shield"><span>✓</span></div>
            <div className="graphic-caption"><span className="pulse" /> PREVENT · PROTECT · IMPROVE</div>
          </div>
        </section>

        <section className="section-block">
          <div className="section-heading"><div><div className="eyebrow">YOUR DAILY SYSTEM</div><h2>HSE work modules</h2></div><span className="section-note">BUILT AROUND YOUR WORK</span></div>
          <div className="module-grid" id="modules">
            {modules.map((m) => <article className="module-card" key={m.title}><div className="module-top"><span className="module-icon">{m.icon}</span><span className="module-tag">{m.tag}</span></div><h3>{m.title}</h3><p>{m.desc}</p><a href="#" aria-label={`Open ${m.title}`}>Explore <span>→</span></a></article>)}
          </div>
        </section>

        <section className="bottom-grid">
          <div className="panel">
            <div className="eyebrow">RECOMMENDED SETUP</div><h2>Your first steps</h2>
            {priorities.map((p,i)=><div className="step" key={p[0]}><span className="step-number">0{i+1}</span><div><h3>{p[0]}</h3><p>{p[1]}</p></div><span className="step-tag">{p[2]}</span></div>)}
          </div>
          <div className="ai-panel">
            <div className="ai-symbol">✳</div><div className="eyebrow green">AI SUPPORT · READY TO CONNECT</div><h2>Your HSE copilot</h2><p>Use AI to draft reports, organize inspections, explain safety concepts and support your learning — with source checks and human review.</p><div className="ai-foot"><span className="status-dot" /> AI provider not configured</div>
          </div>
        </section>
        <footer><span>HSE WORKSTATION</span><span>Built for learning, prevention and continuous improvement.</span></footer>
      </section>
    </main>
  );
}
