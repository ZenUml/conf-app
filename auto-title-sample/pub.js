const R={};G.reqs.length=0;await p.goto('about:blank');R.ok=await open();await f.getByRole('tab',{name:'Sequence'}).click();R.sample=await stable('');
await setCode('Cart.checkout() {\n  Stock.reserve()\n  Payment.charge()\n}');R.after=await stable(R.sample);await f.getByRole('button',{name:'Publish',exact:true}).first().click();await dlg().last().waitFor({state:'detached',timeout:40000});await sleep(1500);
await pagePub();return R
