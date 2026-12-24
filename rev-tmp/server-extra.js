test('REV-A cobro que Funtico tarda en enseñar + REINTENTAR enseguida, según qué haga con la reserva gastada', withDir(async (dir) => {
  for (const [room, spent] of [[R1, 'charge'], [R2, '4xx']]) {
    const clock = { t: T0 }; const { relay, fx, fail } = boot(dir, { clock });
    const n0 = fx.charges.length; fx.ctl.spent = spent;
    fail[START] = 'lost'; const a = await bridgeEnter(relay, room, ANA); delete fail[START];
    fx.sessions.clear();
    clock.t += 5000; const b = await bridgeEnter(relay, room, ANA);
    console.log('REV-A', spent, JSON.stringify(a), JSON.stringify(b), 'cobros', fx.charges.length - n0);
    const st = (await state(relay, room, ANA)).body; console.log('  estado', JSON.stringify({ r: st.reserved, d: st.doubt, j: st.joined }));
    if (spent === '4xx') {
      clock.t += 120000; const s2 = (await state(relay, room, ANA)).body; const c = await bridgeEnter(relay, room, ANA);
      console.log('REV-B tras 2 min sin que Funtico lo enseñe', JSON.stringify({ r: s2.reserved, d: s2.doubt }), JSON.stringify(c), 'cobros', fx.charges.length - n0);
    }
  }
}));
