// Synthetic DSL only. No customer content.
const big = (() => { const P = 'ABCDEFGH'.split('').map((c) => 'Service' + c); let s = 'title Large order flow\n' + P.map((p) => '@Control ' + p).join('\n') + '\n'
  for (let k = 0; k < 6; k++) { let ind = ''; for (let i = 0; i < 20; i++) { const p = P[(i + k) % 8]; s += `${ind}r${k}_${i} = ${p}.step${i}(orderId, payload) {\n`; ind += '  '; if (i % 5 === 4) s += `${ind}if (ready${i}) { ${P[(i + 3) % 8]}.check${i}() } else { ${P[(i + 5) % 8]}.skip${i}() }\n` } for (let i = 19; i >= 0; i--) { ind = '  '.repeat(i); s += ind + '}\n' } } return s })()
const long = 'a very long description that keeps going well past the width of the two participants it sits between'
export const cases = [
  ['basic', 'Client->Server: request\nServer->DB: query\nDB-->Server: rows\nServer-->Client: response\nClient->Client: think\nClient.log("done")'],
  ['nested', 'Client.submit(order) {\n  Api.create(order) {\n    ok = Repo.save(order) {\n      validate() {\n        normalise()\n      }\n      return id\n    }\n    return ok\n  }\n}'],
  ['alt-try', 'title Payment\nUser.pay(card) {\n  if (valid) {\n    Gateway.charge(card)\n  } else if (retry) {\n    Gateway.retry()\n  } else {\n    User.fail()\n  }\n  try {\n    Ledger.post()\n  } catch (Error e) {\n    Ledger.rollback()\n  } finally {\n    Ledger.close()\n  }\n}'],
  ['fragments', 'title Every fragment\nA.start() {\n  while (more) { B.next() }\n  par { B.x()\n C.y() }\n  opt { C.z() }\n  critical("lock") { B.lock() }\n  section("group") { C.g() }\n  ref("Login flow", A, B)\n}\n== Phase 2 ==\nA->C: done'],
  ['title-plain', 'title Order service overview\nA->B: hello\nB->C: world'],
  ['title-long', `title ${long}\nA->B: hi`],
  ['long-text', `A->B: ${long}\nif ("${long}") {\n  B->C: ok\n} else {\n  B->A: no\n}\n// ${long}\nB.call()\n== ${long} ==`],
  ['long-names', '@Actor "Customer Relationship Manager"\n@Database "Primary Transaction Archive"\n"Customer Relationship Manager"->"Primary Transaction Archive": save\n"Primary Transaction Archive"->"Customer Relationship Manager": ok'],
  ['create', 'A.run() {\n  o = new Order(cart) {\n    item = new Item()\n    return item\n  }\n  Order.confirm()\n  validate() { check() }\n  p = new Payment(o)\n}'],
  ['comments', '// **bold** and `code`\n// - one\n// - two\nA->B: hi\n// [red]\nB->C: red\nB-->A: back'],
  ['groups-icons', 'group Core { @VPC Gateway @Lambda Orders }\n@Actor Client\n@RDS Database\nClient->Gateway.place() {\n  Orders.create() {\n    Database->Orders: stored\n  }\n}'],
  ['ret-value', 'A.m() {\n  B.n() {\n    return result\n  }\n  return "all done"\n}'],
  ['ret-bare-then-msg', 'A.m() {\n  B.n() {\n    return\n  }\n  return\n  C.after()\n}\nA->B: later'],
  ['ret-bare-then-value', 'A.m() {\n  B.n() {\n    return\n    result\n  }\n}'],
  ['ret-async-pair', 'A.m() {\n  B.n() {\n    return B->A: payload\n  }\n}'],
  ['ret-async-to', 'A.m() {\n  B.n() {\n    return A: payload\n  }\n}'],
  ['at-return', 'A.m() {\n  B.n() {\n    @return B->A: payload\n  }\n}\n@return\nB->A: late'],
  ['dash-return', 'A->B: ask\nB-->A: answer\nA->B.m { return ok }'],
  ['malformed-open', 'A.m() {\n  B.n(\n  if (x {\n    C.y()\n'],
  ['malformed-else', 'if (a) {\n  A->B: x\n} else\nB->C: y\n'],
  ['in-arg', 'X.read(in)\nX.copy(in, out)\nforEach (x in xs) { X.use(x) }'],
  ['cjk', 'title 下单流程\n用户->网关: 提交订单\n网关->库存: 锁定库存\nif (库存充足) {\n  网关->支付: 扣款\n} else {\n  网关->用户: 库存不足\n}'],
  ['self-long', 'title Self calls\nA.run() {\n  validateTheIncomingRequestAgainstTheSchema(payload)\n  B.save() {\n    recalculateEveryDerivedBalanceForTheAccount(id)\n  }\n}'],
  ['self-long-edge', 'A->B: go\nB.handle() {\n  rebuildTheCompleteSearchIndexForEveryTenant(all, options, retries)\n}'],
  ['self-very-long', 'A->B: go\nA->A: this internal step has a long sentence as its label because the author wrote the whole business rule here instead of a short method name\nB->C: next'],
  ['create-after-ret', 'A.run() {\n  x = B.load() {\n    y = C.read()\n  }\n  o = new Order(x)\n  o.save()\n}'],
  ['create-repeat', 'A.run() {\n  new Job()\n  new Job()\n  B.done()\n}'],
  ['create-after-self', 'A.run() {\n  validate() { check() { deep() } }\n  ref("Login", A, B)\n  new Order()\n  B.ok()\n}'],
  ['else-after-assign', 'A.run() {\n  if (x) {\n    r = B.one()\n  } else {\n    s = B.two()\n  }\n  try { B.t() } catch { } finally { }\n}'],
  ['large', big],
].map(([id, code]) => ({ id, type: 'sequence', code }))
const ind = (s) => 'zenuml\n' + s.split('\n').map((l) => '  ' + l).join('\n')
for (const id of ['basic', 'alt-try', 'fragments', 'create', 'groups-icons', 'ret-async-to', 'ret-bare-then-msg', 'long-text']) cases.push({ id: 'mmd-' + id, type: 'mermaid', code: ind(cases.find((c) => c.id === id).code) })
export const bombs = [['changelog-example', '<< A{new'], ['newnew', '<< A{newnew'], ['dot-m', '<<.m{).n'], ['actor', 'B<< x{ x@Actor'], ['eq', '= <<x{ B\n A ] -->'], ['arrow', '}->-->g<<B{>>Aif']]
