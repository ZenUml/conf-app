const fs = require('fs')
const sharp = require('sharp')
const assert = require('node:assert/strict')
async function scan(file) {
 const {data,info:{width,channels}} = await sharp(__dirname+'/'+file).raw().toBuffer({resolveWithObject:true})
 const count = (y)=>{let hits=0;for(let x=0;x<width;x++){
  const p=(y*width+x)*channels
  if(data[p]===220 && data[p+1]===223 && data[p+2]===228) hits++
 }return hits}
 const rows = [69,70,71,124,125,126].map(count)
 assert.equal(rows[0],0,file)
 const before=file.startsWith("before-")
 const sidebar=file.endsWith("expanded.png")?1:0
 assert.equal(rows[1],before?sidebar:width,file)
 assert.equal(rows[2],sidebar,file)
 assert.equal(rows[3],sidebar,file)
 assert.equal(rows[4],width,file)
 assert.equal(rows[5],sidebar,file)
 console.log(file,"top",rows[1],"bottom",rows[4],"width",width)
}
async function run(){
 const files=fs.readdirSync(__dirname).filter(n=>n.endsWith('.png')&&/^(before-local|after)-/.test(n))
 for(const file of files) await scan(file)
 console.log(files.length,'screenshots checked')
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
