import {readFileSync,writeFileSync,existsSync,readdirSync} from 'node:fs'
const notices=['NOVA Community · npm acknowledgements\nInstalled dependencies and build tools on Windows x64. Optional packages for other operating systems are listed separately in package-lock.json.']
const seen=new Set()
for(const [key,data] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)){
 if(!key||!existsSync(key+'/package.json'))continue
 const {name,version}=JSON.parse(readFileSync(key+'/package.json'))
 if(seen.has(name+'@'+version))continue
 seen.add(name+'@'+version)
 const files=readdirSync(key).filter(x=>/^(license|licence|copying|notice)(\.(md|txt))?$/i.test(x))
 notices.push('='.repeat(64)+'\n'+name+'@'+version+' · '+data.license+'\nhttps://www.npmjs.com/package/'+name+'/v/'+version+'\n'+files.map(x=>readFileSync(key+'/'+x,'utf8')).join('\n'))
 if(!files.length)console.log('check notice:',name)
}
writeFileSync('licenses/npm-notices.txt',notices.join('\n\n'))
console.log('Indexed packages:',seen.size)
