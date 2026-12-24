test('REV-1 cambio a duda + lista caída tras el «no»: ¿sigue la nota?', async () => {
  for (const st of ['doubt', 'reserved']) {
    const x = await heldRoom(); const g = await x.real.getRoomState(A);
    const extra = { reserved: null, doubt: null, [st]: { entryFee: 250, currency: 1 } };
    x.patch.getRoomState = async () => ({ ok: true, value: { ...g.value, ...extra } });
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.joinRoom = async () => no(409, 'fee_changed');
    x.patch.listRooms = async () => no(502, undefined, 'network');
    await x.answer(() => x.s.onMain());
    console.log('REV-1', st, x.s.phase, x.s.infoTxt.text, JSON.stringify(x.marks()));
    x.s.leave();
    const m = x.M.flow.roomMarks(7001);
    console.log('REV-1', st, 'filas con la sala ya cerrada:', x.M.flow.roomRows(m, [], []).length);
  }
});
test('REV-2 reserva de otro dispositivo, sala vista aquí y ya fuera de la lista: COMPROBAR da plaza', async () => {
  const x = await setup();
  x.go({ roomId: A }); await x.at('confirm'); x.s.leave();
  const g = await x.real.getRoomState(A);
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.patch.getRoomState = async () => ({ ok: true, value: { ...g.value, reserved: { entryFee: 250, currency: 1 }, doubt: { entryFee: 250, currency: 1 } } });
  x.go({ roomId: A }); await x.at('seat');
  console.log('REV-2 antes', x.s.main.text, JSON.stringify(x.marks()));
  x.patch.getRoomState = null;
  x.patch.joinRoom = async (id) => x.real.joinRoom(id, { confirmed: true, entryFee: 250, currency: 1 });
  x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'plaza');
  console.log('REV-2 plaza', x.s.phase, x.s.noteTxt.text, 'joined', (await x.state(A)).joined, 'notas', JSON.stringify(x.marks()));
  x.s.leave();
  console.log('REV-2 filas', x.M.flow.roomRows(x.M.flow.roomMarks(7001), [], []).length);
});
test('REV-3 reserva sin aclarar y catálogo cambiado: ¿hay salida?', async () => {
  for (const listed of [false, true]) {
    const x = await heldRoom();
    x.go({ roomId: A }); await x.at('confirm');
    if (!listed) x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.patch.joinRoom = async () => no(409, 'room_catalog_changed');
    for (let i = 0; i < 4; i++) { await x.answer(() => x.s.onMain()); if (x.s.next) break; }
    console.log('REV-3 listed', listed, x.s.phase, x.s.infoTxt.text, '|', x.s.main.text, '| renunciar:', !!x.s.onAlt, JSON.stringify(x.marks()), 'pendingRoom', await x.M.flow.pendingRoom(x.real));
  }
});
test('REV-4 «no» definitivo y el estado da 404 (proxy)', async () => {
  const x = await setup(); x.go({ roomId: A }); await x.at('confirm');
  x.patch.joinRoom = async () => no(409, 'room_full'); x.patch.getRoomState = async () => no(404);
  x.s.onMain(); await x.at('error'); console.log('REV-4', x.s.infoTxt.text, JSON.stringify(x.marks()));
});
