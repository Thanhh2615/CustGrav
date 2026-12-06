import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const preload = ts.transpileModule(readFileSync(path.resolve('src/customPreload.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const modelsUrl = 'http://localhost:50999/fetchAvailableModels';
const customModel = { name: 'example', displayName: 'Example', externalModelName: 'example-model' };

function createFixture(response: Response, models: unknown[] = [customModel]) {
  let onDomLoaded = () => {};
  const exposeInMainWorld = vi.fn();
  const vendorStorage = Object.freeze({ getItems: vi.fn(), updateItems: vi.fn() });
  const nativeFetch = vi.fn().mockResolvedValue(response);
  const getModels = vi.fn().mockResolvedValue(models);
  const nativeOpen = vi.fn();
  const nativeSend = vi.fn();
  class TestXHR {
    readyState = 0;
    status = 0;
    responseType = '';
    contentType = 'application/json';
    responseText = '{"models":{"existing":{"displayName":"Existing"}}}';
    response: unknown = this.responseText;
    onreadystatechange: ((event: Event) => unknown) | null = null;
    onload: (() => void) | null = null;
    open(...args: unknown[]) {
      nativeOpen(...args);
    }
    send(...args: unknown[]) {
      nativeSend(...args);
    }
    getResponseHeader() {
      return this.contentType;
    }
  }
  const origOpen = TestXHR.prototype.open;
  const origSend = TestXHR.prototype.send;
  const window = {
    location: { href: 'http://localhost:54321/', pathname: '/', hash: '' },
    nativeStorage: vendorStorage,
    fetch: nativeFetch as typeof fetch,
    addEventListener: (name: string, callback: () => void) => {
      if (name === 'DOMContentLoaded') onDomLoaded = callback;
    },
  };
  runInNewContext(preload, {
    exports: {},
    require: (id: string) => {
      if (id !== 'electron') throw new Error(`Unexpected preload dependency: ${id}`);
      return {
        contextBridge: { exposeInMainWorld },
        ipcRenderer: { invoke: getModels },
        webFrame: {},
      };
    },
    window,
    document: { querySelectorAll: () => [], getElementById: () => null },
    location: window.location,
    setInterval: vi.fn(),
    XMLHttpRequest: TestXHR,
    URL,
    Request,
    Response,
    console,
  });
  onDomLoaded();
  return {
    window,
    nativeFetch,
    getModels,
    TestXHR,
    origOpen,
    origSend,
    nativeOpen,
    nativeSend,
    exposeInMainWorld,
    vendorStorage,
  };
}

describe('preload compatibility under contextIsolation', () => {
  it('runs with Electron alone and preserves APIs exposed by the vendor preload', () => {
    const fixture = createFixture(new Response());
    expect(fixture.exposeInMainWorld).not.toHaveBeenCalled();
    expect(fixture.window.nativeStorage).toBe(fixture.vendorStorage);
    expect(Object.keys(fixture.window.nativeStorage)).toEqual(['getItems', 'updateItems']);
  });

  it('leaves window.fetch and XMLHttpRequest.prototype references untouched after DOMContentLoaded', async () => {
    const original = new Response('{"models":{"existing":{"displayName":"Existing"}}}', {
      headers: { 'content-type': 'application/json' },
    });
    const fixture = createFixture(original);
    expect(fixture.window.fetch).toBe(fixture.nativeFetch);
    expect(fixture.TestXHR.prototype.open).toBe(fixture.origOpen);
    expect(fixture.TestXHR.prototype.send).toBe(fixture.origSend);

    const res = await fixture.window.fetch(modelsUrl);
    expect(res).toBe(original);
    expect(fixture.nativeFetch).toHaveBeenCalledWith(modelsUrl);

    const xhr = new fixture.TestXHR();
    xhr.open('GET', modelsUrl, true);
    xhr.send(null);
    expect(fixture.nativeOpen).toHaveBeenCalledWith('GET', modelsUrl, true);
    expect(fixture.nativeSend).toHaveBeenCalledWith(null);
    expect(fixture.getModels).not.toHaveBeenCalled();
  });
});
