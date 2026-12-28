"""浏览器回归测试：pip install playwright && playwright install chromium，然后 python test/e2e.py。"""
import os
import pathlib
import subprocess
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / 'testdata'
BASE = 'http://127.0.0.1:8765/'

exe = os.path.join(tempfile.mkdtemp(), 'previewd.exe' if os.name == 'nt' else 'previewd')
subprocess.run(['go', 'build', '-o', exe, './cmd/previewd'], cwd=ROOT, check=True)
env = {k: v for k, v in os.environ.items() if k != 'PREVIEW_SECRET'}
server = subprocess.Popen([exe, '-addr', '127.0.0.1:8765', '-dir', str(DATA)], env=env,
                          stderr=subprocess.DEVNULL)
failures = []


def check(ok, message):
    print('ok  ' if ok else 'FAIL', message)
    if not ok:
        failures.append(message)


try:
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE)
            break
        except OSError:
            time.sleep(0.1)
    with sync_playwright() as p:
        page = p.chromium.launch().new_page()
        errors, external = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', lambda r: r.url.startswith('http') and not r.url.startswith(BASE)
                and external.append(r.url))
        for path in sorted(DATA.rglob('*')):
            if not path.is_file():
                continue
            name = path.relative_to(DATA).as_posix()
            want = 'error' if name.startswith('invalid/') else 'ok'
            errors.clear()
            page.goto(BASE + '?file=' + name)
            page.wait_for_selector('#view[data-state]', timeout=60000)
            got = page.get_attribute('#view', 'data-state')
            check(got == want and not errors, f'{name}: {got} {errors[:1] or ""}')

        for name, word in [('word/layout.docx', '营业收入'), ('powerpoint/multi.pptx', '内容甲'),
                           ('excel/chart.xlsx', '研发')]:
            page.goto(BASE + '?file=' + name)
            page.wait_for_selector('#view[data-state=ok]')
            page.fill('#query', word)
            page.press('#query', 'Enter')
            page.wait_for_selector('#count:not(:empty)')
            check('处' in page.inner_text('#count'), f'查找 {name}: {page.inner_text("#count")}')
            page.click('#zoomIn')
            page.click('#zoomOut')
            page.click('#fit')
        # PDF 文字层与查找。
        page.goto(BASE + '?file=pdf/simple.pdf')
        page.wait_for_selector('#view[data-state=ok] .textLayer span', state='attached')
        word = page.locator('.textLayer span').first.inner_text().split()[0]
        page.fill('#query', word)
        page.press('#query', 'Enter')
        for _ in range(100):
            if page.inner_text('#count'):
                break
            time.sleep(0.1)
        check(page.inner_text('#count').endswith('处') and page.evaluate("CSS.highlights.size") > 0, f'查找 pdf: {page.inner_text("#count")}')

        # 打印：拦下系统打印框，只检查生成的页面数。
        page.add_init_script('window.__printed = 0; window.print = () => { window.__printed++ }')
        for name, sheets in [('word/layout.docx', 1), ('powerpoint/multi.pptx', 3), ('excel/chart.xlsx', 1)]:
            page.goto(BASE + '?file=' + name)
            page.wait_for_selector('#view[data-state=ok]')
            page.click('#print')
            if page.wait_for_selector('dialog .primary, .print-root', state='attached').get_attribute('class') == 'primary':
                page.click('dialog .primary')
            for _ in range(300):
                if page.evaluate('window.__printed'):
                    break
                time.sleep(0.1)
            got = page.locator('.print-root > div').count()
            check(got == sheets, f'打印 {name}: {got} 页')
        check(not external, f'没有外部请求 {external[:3]}')
finally:
    server.kill()

raise SystemExit(f'{len(failures)} 项失败' if failures else 0)
