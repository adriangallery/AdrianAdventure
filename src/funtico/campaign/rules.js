// F3.4 (plan FUNTICO_ADVENTURE): las `StarRules` de Funtico (agents.md §9) evaluadas como el servidor, y en texto para
// las pistas. JS puro (sin imports): lo usan el navegador (stars.ts, levels.ts), el script de niveles y los tests de
// Node. Tipos en rules.d.ts.
//
// Reglas del formato: `Win` = todas sus condiciones (al menos una); `Stars` = tiers 1, 2 y 3, cada uno con condiciones
// que se cumplen TODAS (no hay OR dentro de un tier); la carrera se lleva el tier más alto que se cumple; un tier sin
// condiciones vale para cualquier victoria. Booleanos = 1/0.

const num = (v) => {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** ¿Se cumple una condición? Una métrica que falta no cumple nada. */
export function holds(c, m) {
  const v = num(m?.[c.Metric]);
  if (v === null) return false;
  switch (c.Op) {
    case '>=': return v >= c.Value;
    case '<=': return v <= c.Value;
    case '>': return v > c.Value;
    case '<': return v < c.Value;
    case '==': return v === c.Value;
    case '!=': return v !== c.Value;
    default: return false;
  }
}

export function allHold(cs, m) {
  return (cs ?? []).every((c) => holds(c, m));
}

/** Win y estrellas como el servidor: sin Win, 0; si no, el tier más alto cuyas condiciones se cumplen todas. */
export function evaluateRules(rules, m) {
  const isWin = (rules?.Win?.length ?? 0) > 0 && allHold(rules.Win, m);
  const tiers = [1, 2, 3].map((s) => {
    const tier = rules?.Stars?.find((t) => t.Star === s);
    return isWin && !!tier && allHold(tier.Conditions, m);
  });
  let stars = 0;
  for (let s = 3; s >= 1; s--) if (tiers[s - 1]) { stars = s; break; }
  return { isWin, stars, tiers };
}

/** El `time_s <= X` del tier 3 (el par que manda el servidor), o null. */
export function parFromRules(rules) {
  const tier = rules?.Stars?.find((t) => t.Star === 3);
  const c = tier?.Conditions?.find((x) => x.Metric === 'time_s' && (x.Op === '<=' || x.Op === '<'));
  return c ? c.Value : null;
}

export function formatClock(s) {
  const t = Math.max(0, Math.floor(Number(s) || 0));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

const EN = {
  'stars.finish': 'FINISH THE CASE',
  'stars.direction': 'HINTS: DIRECTION ONLY',
  'stars.underPar': 'NO HINTS AND UNDER {par}',
};
const enTr = (key, p = {}) => (EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? ''));

/** Una condición en texto genérico (lo que se edite en el portal y no reconozcamos). */
function conditionText(c) {
  const v = c.Metric === 'time_s' ? formatClock(c.Value) : String(c.Value);
  return `${String(c.Metric).toUpperCase()} ${c.Op} ${v}`;
}

/**
 * Las reglas de los tres tiers en texto. Reconoce las formas de nuestro campaign_levels.json y las pinta con las frases
 * de siempre (`stars.*`); cualquier otra regla editada en el portal sale tal cual («FAILS <= 3»): la pista nunca miente.
 */
export function ruleLines(rules, tr = enTr) {
  return [1, 2, 3].map((s) => {
    const cs = rules?.Stars?.find((t) => t.Star === s)?.Conditions ?? [];
    if (cs.length === 0) return tr('stars.finish');
    if (cs.length === 1 && cs[0].Metric === 'hint_max_level' && cs[0].Op === '<=' && cs[0].Value === 1) return tr('stars.direction');
    if (cs.length === 2 && cs.some((c) => c.Metric === 'hints' && c.Op === '==' && c.Value === 0)) {
      const tc = cs.find((c) => c.Metric === 'time_s' && c.Op === '<=');
      if (tc) return tr('stars.underPar', { par: formatClock(tc.Value) });
    }
    return cs.map(conditionText).join(' + ');
  });
}
