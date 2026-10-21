const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

// Render the actual route guard with only Next's navigation boundary mocked.
function loadGuard(navigation) {
  const file = path.join(
    __dirname,
    '../apps/web/components/protected-route.tsx',
  );
  const {outputText} = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
  });
  const module = {exports: {}};
  const localRequire = name =>
    name === 'next/navigation' ? navigation : require(name);
  new Function('require', 'module', 'exports', outputText)(
    localRequire,
    module,
    module.exports,
  );
  return module.exports.ProtectedRoute;
}

test('session guard handles success, outages, retry, expiry and route changes', async () => {
  const originalFetch = global.fetch;
  const originalWindow = global.window;
  let renderer;
  let currentPath = '/files';
  const redirects = [];
  const router = {replace: value => redirects.push(value)};
  const Guard = loadGuard({
    usePathname: () => currentPath,
    useRouter: () => router,
  });
  const content = React.createElement(
    Guard,
    null,
    React.createElement('p', null, 'Private content'),
  );
  const text = () => JSON.stringify(renderer.toJSON());

  try {
    global.window = {location: {search: '?folder=photos'}};
    global.fetch = async () => ({ok: true, status: 200});
    await act(async () => {
      renderer = create(content);
    });
    assert.match(text(), /Private content/);

    // A route change must hide the old content while the new session is checked.
    let finish;
    global.fetch = () =>
      new Promise(resolve => {
        finish = resolve;
      });
    currentPath = '/backup';
    await act(async () => {
      renderer.update(React.createElement(Guard, null, 'New private content'));
    });
    assert.match(text(), /Checking your session/);
    assert.doesNotMatch(text(), /private content/i);
    await act(async () => {
      finish({ok: false, status: 503});
    });
    assert.match(text(), /Unable to load your account/);
    assert.deepEqual(redirects, []);

    global.fetch = async () => ({ok: true, status: 200});
    await act(async () => {
      renderer.root.findByType('button').props.onClick();
    });
    assert.match(text(), /New private content/);

    // A rejected request offers retry instead of incorrectly logging the user out.
    currentPath = '/recovery';
    global.fetch = async () => {
      throw new Error('Offline');
    };
    await act(async () => {
      renderer.update(React.createElement(Guard, null, 'Hidden content'));
    });
    assert.match(text(), /Unable to load your account/);
    assert.deepEqual(redirects, []);

    // Only an expired session redirects, retaining the requested query string.
    global.fetch = async () => ({ok: false, status: 401});
    await act(async () => {
      renderer.root.findByType('button').props.onClick();
    });
    assert.deepEqual(redirects, [
      '/login?redirectTo=%2Frecovery%3Ffolder%3Dphotos',
    ]);
    assert.doesNotMatch(text(), /Hidden content/);
  } finally {
    if (renderer)
      await act(async () => {
        renderer.unmount();
      });
    global.fetch = originalFetch;
    global.window = originalWindow;
  }
});
