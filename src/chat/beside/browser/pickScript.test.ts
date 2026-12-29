// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

/*
 * What the host reads of a picked element (src-tauri/src/browser/pick.js), on a page here: no value of a field that may hold a
 * secret is in it. Its picture, its frames and the page's own scripts are the real browser's to show (the browser check).
 */
const code = readFileSync(resolve(__dirname, "../../../../src-tauri/src/browser/pick.js"), "utf8");
const run = new Function(`return (${code.slice(code.indexOf("function ("))})`)() as (this: Element, what: string) => string;
const read = (el: Element) => JSON.parse(run.call(el, "element")) as { html: string; text: string; name: string | null; role: string | null; selector: string };

beforeEach(() => {
  // Not in this stand-in for a page: every part shows.
  Element.prototype.checkVisibility = () => true;
});

const SECRETS = [
  '<input type="password" value="S3CRET">',
  '<input type="hidden" name="csrf" value="S3CRET">',
  '<input autocomplete="cc-number" value="S3CRET">',
  '<input autocomplete="section-pay billing cc-csc" value="S3CRET">',
  '<input autocomplete="one-time-code" value="S3CRET">',
  '<input name="cardNumber" value="S3CRET">',
  '<input id="card-cvc" value="S3CRET">',
  '<input placeholder="Security code" value="S3CRET">',
  '<input aria-label="IBAN" value="S3CRET">',
  '<input type="text" name="user_password" data-value="S3CRET" value="S3CRET" title="S3CRET">',
  '<label for="n">Card number</label><input id="n" value="S3CRET">',
  '<textarea name="api_key">S3CRET</textarea>',
  '<select name="cc-exp-month"><option selected>S3CRET</option></select>',
  '<card-number value="S3CRET"></card-number>',
];

describe("what is read of a picked element", () => {
  it.each(SECRETS)("holds no secret of %s", (field) => {
    document.body.innerHTML = `<form id="f"><p>Pay here</p>${field}</form>`;
    const form = document.getElementById("f")!;
    expect(JSON.stringify(read(form))).not.toContain("S3CRET");
    expect(read(form).text).toContain("Pay here");
    // The field itself, picked alone.
    expect(JSON.stringify(read(form.lastElementChild!))).not.toContain("S3CRET");
  });

  it("holds no script, no handler and no whole picture, and is cut short", () => {
    document.body.innerHTML = `<div id="d" onclick="steal()"><script>S3CRET</script><img src="data:image/png;base64,${"A".repeat(5000)}"><p>${"long ".repeat(5000)}</p></div>`;
    const { html, text } = read(document.getElementById("d")!);
    expect(html).not.toMatch(/S3CRET|steal|AAAA/);
    expect(html.length).toBeLessThanOrEqual(4001);
    expect(text.length).toBeLessThanOrEqual(400);
  });

  it("names it, and finds it again", () => {
    document.body.innerHTML = '<ul><li>One</li><li><button>Buy <b>now</b></button></li></ul><input name="email" value="me@site.test">';
    const button = document.querySelector("button")!;
    expect(read(button)).toMatchObject({ role: "button", name: "Buy now", text: "Buy now" });
    expect(document.querySelector(read(button).selector)).toBe(button);
    expect(read(document.querySelector("input")!).html).toContain("me@site.test");
  });
});
