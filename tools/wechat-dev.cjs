'use strict';

// Cocos builds the engine/assets; minigame-helper previews the resulting game.js.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const project = path.resolve(__dirname, '..');
const validAppId = value => typeof value === 'string' && /^wx[0-9a-f]{16}$/.test(value);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function executable(command, env = process.env) {
    if (!command) return null;
    const directories = /[\\/]/.test(command) ? [''] : (env.PATH || '').split(path.delimiter);
    const suffixes = process.platform === 'win32' && !path.extname(command)
        ? ['', '.exe', '.cmd'] : [''];
    for (const directory of directories) for (const suffix of suffixes) {
        const candidate = path.resolve(directory, command + suffix);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
}

function loadConfig(file = path.join(project, 'config/wechat.local.json')) {
    const config = fs.existsSync(file) ? read(file) : {};
    return { ...config,
        appid: config.appid || read(path.join(project, 'assets/resources/configs/platform-config.json')).wechatAppId,
        creator: process.env.COCOS_CREATOR_PATH || config.creator || '',
        helper: process.env.MINIGAME_HELPER_PATH || config.helper || 'minigame-helper',
    };
}

function buildOptions(root, config, output) {
    if (!validAppId(config.appid)) throw Error('请在 platform-config.json 的 wechatAppId 或 config/wechat.local.json 的 appid 填写真实的 wx 开头小游戏 AppID');
    let server;
    try { server = new URL(config.server); } catch { throw Error('请配置本次微信资源的 HTTPS server 地址'); }
    if (server.protocol !== 'https:' || server.username || server.password || server.search || server.hash)
        throw Error('资源 server 必须是无账号、查询参数和片段的 HTTPS 目录');
    const meta = read(path.join(root, 'assets/scene/game.scene.meta'));
    const relative = path.relative(root, output).split(path.sep).join('/');
    if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) throw Error('构建目录必须位于项目内');
    return {
        platform: 'wechatgame', taskName: 'wechatgame', name: config.name || '脑洞转得快',
        buildPath: `project://${relative}`, outputName: 'wechatgame',
        scenes: [{ url: 'db://assets/scene/game.scene', uuid: meta.uuid }], startScene: meta.uuid,
        debug: true, md5Cache: true, mainBundleIsRemote: false,
        mainBundleCompressionType: 'merge_dep', startSceneAssetBundle: false,
        server: server.href.replace(/\/?$/, '/'),
        packages: { wechatgame: { appid: config.appid, orientation: 'portrait', separateEngine: false } },
    };
}

function checkBuild(directory, expectedAppId) {
    directory = path.resolve(directory);
    const errors = [], warnings = [];
    for (const name of ['game.js', 'game.json', 'project.config.json']) {
        const file = path.join(directory, name);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile() || !fs.statSync(file).size)
            errors.push(`缺少 Cocos 构建产物：${name}`);
    }
    if (errors.length) return { directory, errors, warnings };
    try {
        const config = read(path.join(directory, 'project.config.json'));
        if (config.compileType !== 'game') errors.push('compileType 必须是 game，不能使用小程序或抖音包');
        if (!validAppId(config.appid)) errors.push('构建包缺少有效的微信小游戏 AppID');
        if (expectedAppId && config.appid !== expectedAppId) errors.push('构建 AppID 与本地配置不一致');
        if (read(path.join(directory, 'game.json')).deviceOrientation !== 'portrait') errors.push('游戏必须竖屏构建');
        if (/<%[=-]?/.test(fs.readFileSync(path.join(directory, 'game.js'), 'utf8')))
            errors.push('game.js 中仍有未渲染的 EJS 模板');
        const src = path.join(directory, 'src');
        const names = fs.existsSync(src) ? fs.readdirSync(src).filter(name => /^settings(?:\.[\w-]+)?\.json$/.test(name)) : [];
        if (names.length !== 1) errors.push('需要恰好一份 Cocos src/settings[.hash].json，不能混用历史产物');
        else {
            const settings = read(path.join(src, names[0]));
            if (settings.engine?.platform !== 'wechatgame') errors.push('settings.engine.platform 不是 wechatgame');
            const assets = settings.assets || {};
            const bundles = assets.remoteBundles || [];
            if (bundles.length && !/^https:\/\//.test(assets.server || '')) errors.push('远程 Bundle 缺少 HTTPS 资源服务器');
            for (const bundle of bundles) {
                const version = assets.bundleVers?.[bundle];
                if (!version || !/^[\w-]+$/.test(bundle) || !/^[\w-]+$/.test(String(version))) {
                    errors.push(`远程 Bundle 版本无效：${bundle}`); continue;
                }
                const relative = path.join(bundle, `config.${version}.json`);
                const roots = [path.join(directory, 'remote'), path.join(path.dirname(directory), 'remote')];
                if (!roots.some(root => fs.existsSync(path.join(root, relative))))
                    errors.push(`缺少同次构建的远程资源：${relative}`);
            }
            if (bundles.length) warnings.push('真机运行前须部署同次构建的完整 remote，并配置资源下载合法域名；本检查不证明服务器已部署');
        }
    } catch (error) { errors.push(`构建配置读取失败：${error.message}`); }
    return { directory, errors, warnings };
}

function assertBuild(directory, expectedAppId) {
    const report = checkBuild(directory, expectedAppId);
    if (report.errors.length) throw Error(report.errors.join('\n'));
    return report;
}

function run(command, args) {
    const file = executable(command);
    if (!file) throw Error(`未安装或找不到：${command}`);
    let program = file, argv = args;
    // npm's Windows .cmd shim cannot run with shell:false; use its JS entry directly.
    if (file.endsWith('.cmd') && path.basename(file).toLowerCase() === 'minigame-helper.cmd') {
        const entry = path.join(path.dirname(file), 'node_modules/@weadmin/minigame-helper/cli/index.js');
        if (!fs.existsSync(entry)) throw Error('请把 MINIGAME_HELPER_PATH 指向 minigame-helper 的 cli/index.js');
        program = process.execPath; argv = [entry, ...args];
    } else if (file.endsWith('.js')) { program = process.execPath; argv = [file, ...args]; }
    const result = spawnSync(program, argv, { cwd: project, stdio: 'inherit', shell: false });
    if (result.error) throw result.error;
    if (result.signal) throw Error(`命令被 ${result.signal} 中断`);
    return result.status;
}

function doctor(config) {
    const missing = [];
    const version = read(path.join(project, 'package.json')).creator?.version;
    if (version !== '3.8.8') missing.push(`工程 Creator 版本为 ${version}，请核对构建工具版本`);
    if (!executable(config.creator)) missing.push('尚未配置可执行的 Cocos Creator 3.8.8 路径');
    if (!validAppId(config.appid)) missing.push('尚未填写真实微信小游戏 AppID');
    if (!config.server) missing.push('尚未配置微信资源服务器 server');
    if (!executable(config.helper)) missing.push('尚未安装 minigame-helper 或配置 MINIGAME_HELPER_PATH');
    return { creatorVersion: version, missing,
        note: '此项目是 Cocos 源码；助手预览需要 Creator 生成的 game.js，不能直接打开 assets/scene/game.scene',
        runtime: { wechatRewardedAdConfigured: !!read(path.join(project, 'assets/resources/configs/platform-config.json')).wechatRewardedAdUnitId },
    };
}

function main(argv = process.argv.slice(2)) {
    const [action = 'doctor', ...args] = argv;
    const config = loadConfig();
    const marker = path.join(project, 'local/wechat-trial/latest-build.json');
    if (action === 'doctor') {
        const report = doctor(config); console.log(JSON.stringify(report, null, 2));
        return report.missing.length ? 1 : 0;
    }
    if (action === 'build') {
        if (!executable(config.creator)) throw Error('未找到 Cocos Creator 3.8.8；请在本机配置 COCOS_CREATOR_PATH 后构建');
        // Unique output avoids accepting a stale successful package after a failed build.
        const parent = path.join(project, 'build/wechat-trial'); fs.mkdirSync(parent, { recursive: true });
        const output = fs.mkdtempSync(path.join(parent, 'run-'));
        const options = buildOptions(project, config, output);
        const configFile = path.join(output, 'build-config.json');
        if (/[;\r\n]/.test(configFile)) throw Error('Cocos 命令行配置路径不能包含分号或换行');
        fs.writeFileSync(configFile, JSON.stringify(options, null, 2));
        const code = run(config.creator, ['--project', project, '--build', `configPath=${configFile}`]);
        // Cocos officially returns 36 on success, not the usual shell exit code 0.
        if (code !== 36) throw Error(`Cocos 构建未成功（退出码 ${code}），未更新最近成功构建记录`);
        const built = path.join(output, 'wechatgame');
        const report = assertBuild(built, config.appid);
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, JSON.stringify({ directory: built, createdAt: new Date().toISOString() }, null, 2));
        console.log(JSON.stringify(report, null, 2)); return 0;
    }
    if (!['check', 'preview', 'logs', 'screenshot', 'stop'].includes(action)) throw Error('支持 doctor / build / check / preview / logs / screenshot / stop');
    const built = args[0] ? path.resolve(args[0]) : fs.existsSync(marker) ? read(marker).directory : '';
    if (!built) throw Error('尚无成功的微信构建；先执行 npm run wechat:build，或传入已构建目录');
    const report = assertBuild(built, config.appid);
    if (action === 'check') { console.log(JSON.stringify(report, null, 2)); return 0; }
    const commands = { preview: ['preview', 'start'], logs: ['preview', 'logs'], screenshot: ['preview', 'screenshot'], stop: ['preview', 'stop'] };
    return run(config.helper, [...commands[action], '--workspace', built, '--platform', 'codex']);
}

if (require.main === module) {
    try { process.exitCode = main(); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { validAppId, buildOptions, checkBuild, loadConfig, doctor, executable };
