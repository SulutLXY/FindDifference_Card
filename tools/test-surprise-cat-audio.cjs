const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const ts = require(process.env.TYPESCRIPT_PATH || 'D:/CocosCreator/v3.8.8/resources/resources/3d/engine/node_modules/typescript');
const compile = text => ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;
const source=fs.readFileSync('assets/scripts/GameFlow.ts','utf8'),tree=ts.createSourceFile('flow.ts',source,ts.ScriptTarget.Latest,true);
const names=['SURPRISE_CAT_SOUNDS','_lastSurpriseCatSound','_tapClips','_loadTapClip','preloadSurpriseCatSounds','playSurpriseCatSound'];
const body=tree.statements.find(ts.isClassDeclaration).members.filter(m=>names.includes(m.name?.getText(tree))).map(m=>m.getText(tree)).join('\n');
class AudioClip {}
const Flow=vm.runInNewContext(compile(`class GameFlow {${body}};GameFlow;`),{AudioClip,console,
    Math:Object.assign(Object.create(Math),{random:()=>0})});
const tick=()=>new Promise(setImmediate);
const report=JSON.parse(fs.readFileSync('config/surprise-cat-audio-import.json'));
assert.equal(report.files.length,4);assert.ok(report.afterBytes<report.beforeBytes*.1);
for(const item of report.files){assert.equal(crypto.createHash('sha256').update(fs.readFileSync(item.target)).digest('hex'),item.sha256);
    const meta=JSON.parse(fs.readFileSync(item.target+'.meta'));assert.equal(meta.uuid,item.uuid);assert.equal(meta.importer,'audio-clip');}
function setup(){const f=new Flow(),queue=[],played=[];
    Object.assign(f,{isValid:true,enabledInHierarchy:true,_levelLoadVersion:1,game:{node:{activeInHierarchy:true}},save:{data:{soundEnabled:true}},
        _clickSource:{isValid:true,playOneShot:clip=>played.push(clip.path)},_loadGameBundle:async()=>({load(path,Type,done){
            assert.equal(Type,AudioClip);assert.ok(fs.existsSync('assets/PleyGame/'+path+'.mp3'));queue.push({path,done});}})});
    return {f,queue,played,async settle(){await tick();for(const q of queue.splice(0))q.done(null,{path:q.path});await tick();}};}
(async()=>{
    let {f,queue,played,settle}=setup();f.preloadSurpriseCatSounds();await settle();assert.equal(played.length,0,'Preload is silent');
    for(const name of Flow.SURPRISE_CAT_SOUNDS){f._lastSurpriseCatSound='';
        // Force each of the four choices to the head, ensuring every imported sound reaches playback.
        const original=Flow.SURPRISE_CAT_SOUNDS;Flow.SURPRISE_CAT_SOUNDS=[name,...original.filter(n=>n!==name)];
        f.playSurpriseCatSound(()=>true);await settle();assert.ok(played.at(-1).endsWith('/'+name));Flow.SURPRISE_CAT_SOUNDS=original;}
    for(let i=0;i<12;i++){f.playSurpriseCatSound(()=>true);await settle();}
    for(let i=1;i<played.length;i++)assert.notEqual(played[i],played[i-1],'No immediate repetition');
    const count=played.length;f.save.data.soundEnabled=false;f.playSurpriseCatSound(()=>true);f.preloadSurpriseCatSounds();await settle();assert.equal(played.length,count);
    f.save.data.soundEnabled=true;f.playSurpriseCatSound(()=>false);await settle();assert.equal(played.length,count);
    for(const cancel of [f=>f._levelLoadVersion++,f=>f.game.node.activeInHierarchy=false,f=>f.isValid=false,f=>f.save.data.soundEnabled=false,f=>f.feed={isPreview:true}]){
        const s=setup();s.f.playSurpriseCatSound(()=>true);await tick();cancel(s.f);await s.settle();assert.equal(s.played.length,0,'Late audio after lifecycle change is canceled');}
    const s=setup();s.f.playSurpriseCatSound(()=>true);await tick();s.queue.shift().done(Error('offline'));await tick();
    s.f.playSurpriseCatSound(()=>true);await s.settle();assert.equal(s.played.length,1,'Failed asset load can retry');
    console.log('PASS surprise cat audio: real MP3 assets/metadata, all four playable, preload/cache, no adjacent repeat, mute, stale callback and failed-load retry');
})().catch(error=>{console.error(error);process.exitCode=1;});
