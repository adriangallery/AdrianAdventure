# Glosario japonés de la aventura (F5.1c-ja)

Fijado antes de traducir; todas las cadenas de `ja.json` lo siguen. Si se cambia un término aquí, hay que cambiarlo
en todas las cadenas que lo usan (nombre del objeto, sus LOOK, las pistas y el diario dicen lo mismo).

## Registro

| Quién | Registro | Ejemplo |
|---|---|---|
| Dex (jugador, `player`) | forma llana, monólogo seco de detective, pronombre 俺 (y casi siempre sin pronombre); frases cortas; nada de です/ます | 「ランプを押す。揺れた。蛾が三匹、苦情を出した。」 |
| Narrador | forma llana, neutra (である no; だ/た) | |
| Penny (recepcionista) | cortés です/ます, amable con retintín | 「少々お待ちください。」 |
| DOORIS, Ledger, PZ-BOT (máquinas) | estilo de sistema: frases nominales, です/ます seco, katakana técnica | 「PIN認証済み。再入力は二要素認証になりません。」 |
| B.O.T. (camarero robot) | cortés de servicio です/ます, algo mecánico | |
| Chad | cripto-bro chulo: 〜だぜ、マジ、ブロ、草 (sin pasarse) | 「ブロ、ガチホ一択だろ。」 |
| Monos de la piscina (apes) | jerga degen informal | |
| Dr. Satoshi | médico excéntrico, cortés-paternal (です/ます con 〜ですな) | |
| Nurse Gwei | enfermera cortés です/ます, práctica | |
| Anon | lacónico, forma llana, misterioso | |
| Adrian | llano, cercano | |
| Pantallas/terminales | mensaje en japonés de sistema; identificadores, códigos y siglas en latino MAYÚSCULAS | |
| Diario / pistas / objetivos | forma llana, nominal y corta (「〜を探す」) | |

## Nombres propios

| EN | JA | Nota |
|---|---|---|
| Dex | デックス (en texto); DEX en la UI | |
| Adrian | エイドリアン | la persona; las marcas AdrianLAB, AdrianAuctions en latino |
| Penny / Gerald / Fernando (la planta) | ペニー / ジェラルド / フェルナンド | |
| Chad | チャド | igual que la UI (F5.1.md §3) |
| Anon | アノン | |
| Dr. Satoshi | サトシ先生 (nombre en el bocadillo: ドクター・サトシ) | |
| Nurse Gwei | グウェイ看護師 (bocadillo: ナース・グウェイ) | |
| Pepe / Rare Pepe | ペペ / レアペペ | |
| Patient Zero | ペイシェント・ゼロ | nombre propio de la clínica y del «paciente» |
| DOORIS, PZ-BOT, B.O.T., Ledger, MemeLAB, AdrianLAB, $ZERO, ZERO | latino tal cual | marcas/máquinas |
| Ape (los monos NFT) | エイプ | como dice la comunidad (BAYC = エイプ) |
| Liquidity Pool | 流動性プール | |
| Narrator | ナレーター | |

## Objetos y lugares fijos

| EN | JA |
|---|---|
| Note Half (73..) / (..14) | メモの半分 (73..) / (..14) |
| Code Note (7314) | 暗証メモ (7314) |
| Adrian's Keycard | エイドリアンのカードキー |
| Adrian's Ledger | エイドリアンのLedger |
| Golden ZERO Token | 黄金のZEROトークン |
| Mystery Envelope | 謎の封筒 |
| Trading Terminal Key | 取引端末のキー |
| Alpha Pack / Fake Alpha | アルファパック / 偽アルファ |
| Ape Costume | エイプの着ぐるみ |
| Floppy Disk | フロッピー |
| CRT Computer / CRT Printout | CRTパソコン / CRTの印刷 |
| Mining Rig | マイニングリグ |
| Three-Headed Monkey Sticker | 三つ首サルのステッカー |
| Sobriety Chip | 断酒チップ |
| Rubber Duck / Giant Rubber Duck | ゴムのアヒル / 巨大ゴムアヒル |
| Energy Drink / Empty Can / Pizza Slice | エナドリ / 空き缶 / ピザ一切れ |
| Lambo | ランボ |
| Lobby / Basement / Rooftop / Server Room | ロビー / 地下室 / 屋上 / サーバールーム |
| Clinic / Treatment Room / Mountain Path | 診療所 / 治療室 / 山道 |
| CHAPTER N | 第N章 |

## Cripto (forma de la comunidad japonesa)

FUD, FOMO, NFT, DAO, PIN, CRT, VIP, gm, wen lambo: en latino. HODL → ガチホ (HODL si es un juego de palabras con la
palabra), rug pull → ラグプル, airdrop → エアドロ, mint → ミント, gas → ガス代, wallet → ウォレット, seed phrase →
シードフレーズ, private key → 秘密鍵, token → トークン, diamond hands / paper hands → ダイヤモンドハンド /
ペーパーハンド, to the moon → 月まで (トゥ・ザ・ムーン), pump/dump → パンプ/ダンプ, whale → クジラ, degen → ディジェン,
alpha → アルファ, bag holder → 含み損ホルダー, «Not your keys, not your coins» → 「秘密鍵を持たぬ者に、コインはない」.

## Verbos SCUMM y la frase verbo + objeto

| EN | JA | | EN | JA |
|---|---|---|---|---|
| Walk to | 移動 | | Open / Close | 開ける / 閉める |
| Look / Look at | 見る | | Push / Pull | 押す / 引く |
| Pick up / Take | 取る | | Talk / Talk to | 話す |
| Give | 渡す | | Use | 使う |
| with / to (enlace) | → / → | | | |

**Limitación del motor.** `sentenceText` (src/systems/Sentence.ts) compone siempre `verbo objeto [enlace destino]`
con espacios, en el orden inglés. El japonés pide 「ランプを見る」「カギをドアに使う」「ピザをチャドに渡す」, y con la
concatenación actual sale 「見る ランプ」「使う カギ → ドア」「渡す ピザ → チャド」. Lo he dejado así a propósito: el
verbo en forma de diccionario delante se lee como una orden de menú (estilo de las aventuras de menú japonesas) y la
flecha evita partículas que quedarían mal colocadas (「使う カギ と ドア」 sería peor). Para una frase natural haría
falta una plantilla por idioma (p. ej. `ja: '{item}を{target}に{verb}'`, `'{target}を{verb}'`); lo decide el
orquestador.
