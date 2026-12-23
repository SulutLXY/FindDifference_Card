const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const ts = require(process.env.TYPESCRIPT_PATH || 'D:/CocosCreator/v3.8.8/resources/resources/3d/engine/node_modules/typescript');
const output = {};
const playerInfo = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('assets/scripts/services/PlayerInfoService.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: playerInfo, setTimeout, clearTimeout });
const testMath = Object.create(Math);
let pc = false, login, subscribeCalls = 0, share;
const host = { tt: {
    getSystemInfoSync: () => ({ platform: pc ? 'windows' : 'android' }),
    getLaunchOptionsSync: () => ({}),
    login: args => { login = args; },
    addShortcut: args => args.success({}),
    showFavoriteGuide: args => args.success({ isFavorited: false }),
    requestFeedSubscribe: args => { subscribeCalls++; assert.equal(args.allScene, true); args.success({ success: false }); },
    shareAppMessage: args => { share = args; },
} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('assets/scripts/services/PlatformService.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: output, globalThis: host, console, setTimeout, clearTimeout, Math: testMath,
    require: name => name === 'cc/env' ? { BYTEDANCE: true, WECHAT: false }
        : name.includes('Sidebar') ? { SidebarService: class {} } : playerInfo,
});
(async () => {
    const service = new output.PlatformService();
    service.configure({ desktopEnabled: true, favoriteEnabled: true });
    assert.match(await service.addDesktop(), /请求已完成/);
    assert.equal(await service.favoriteGame(), '暂未收藏游戏');
    assert.match(await service.subscribeFeed(), /登录/);
    assert.equal(subscribeCalls, 0);
    login.success({ code: 'test' }); login.complete();
    host.tt.checkFeedSubscribeStatus = args => {
        assert.equal(args.allScene, true); args.success({ status: false });
    };
    assert.equal(await service.checkFeedStatus(), null);
    assert.equal(service.feedSubscribed, false);
    const result = service.subscribeFeed();
    assert.equal(subscribeCalls, 1, 'SDK must be invoked synchronously');
    assert.equal(await result, '暂未订阅');
    host.tt.requestFeedSubscribe = args => args.success({ success: true });
    assert.equal(await service.subscribeFeed(), '订阅成功');
    assert.equal(service.feedSubscribed, true);
    let staleQuery;
    service.feedSubscribed = false;
    host.tt.checkFeedSubscribeStatus = args => { staleQuery = args; };
    const pendingQuery = service.checkFeedStatus();
    while (!staleQuery) await new Promise(setImmediate);
    assert.equal(await service.subscribeFeed(), '订阅成功');
    staleQuery.success({ status: false });
    assert.equal(await pendingQuery, '订阅状态已更新，请重试查询');
    assert.equal(service.feedSubscribed, true, 'A pre-authorization query must not undo accepted subscription');
    host.tt.checkFeedSubscribeStatus = args => args.success({ status: false });
    await service.checkFeedStatus();
    assert.equal(service.feedSubscribed, false, 'platform status overrides cached subscription');
    host.tt.checkFeedSubscribeStatus = args => args.fail({ errMsg: 'query failed' });
    assert.equal(await service.checkFeedStatus(), 'query failed');
    host.tt.addShortcut = args => args.fail({ errMsg: 'cancelled' });
    assert.equal(await service.addDesktop(), 'cancelled');
    service.configure({ douyinShareTemplateIds: ['approved-template'] });
    service.share('city/level'); assert.equal(share.templateId, 'approved-template');
    const config = JSON.parse(fs.readFileSync('assets/resources/configs/platform-config.json', 'utf8'));
    assert.equal(config.douyinShareTemplateIds.length, 6);
    service.configure(config);
    config.douyinShareTemplateIds.forEach((id, index) => {
        testMath.random = () => (index + .5) / 6;
        service.share('city/level'); assert.equal(share.templateId, id);
    });
    pc = true;
    service.configure({ ...config, favoriteEnabled: true });
    assert.equal(service.isPcCompanion, true);
    assert.match(await service.favoriteGame(), /直播伴侣/);
    share = null; service.share('level'); assert.equal(share, null);
    console.log('Passed: desktop/favorite callbacks, subscription login and synchronous invocation, cancellation, share template, PC fallback.');
})().catch(error => { console.error(error); process.exitCode = 1; });
