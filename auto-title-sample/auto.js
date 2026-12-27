const gi=f.getByRole('button',{name:'Got it'});if(await gi.count())await gi.first().click();const R={};R.sample=await stable('');await shot('1-sample');await setCode('flowchart LR\n  Cart --> Stock{In stock?}\n  Stock -->|yes| Charge\n  Charge --> Ship');R.after=await stable(R.sample);await sleep(800);await shot('2-replaced');
await setCode('flowchart LR\n  Login --> Token --> Home');await sleep(7000);R.secondEdit=await T();await shot('3-second-edit');
R.tab=await f.evaluate(()=>document.querySelector('[role=tab][aria-selected=true]')?.innerText);R.reqs=reqs;return R
