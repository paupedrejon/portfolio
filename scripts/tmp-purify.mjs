import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";

const purify = createDOMPurify(new JSDOM("").window);
const html = `<html><body>
<div class="ph" style="background-image:url('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/x.jpg/1280px-x.jpg')"></div>
<img src="https://i.ytimg.com/vi/abc/hqdefault.jpg"/>
<iframe src="https://www.youtube.com/embed/abc?autoplay=1&mute=1" allow="autoplay"></iframe>
</body></html>`;

const out = purify.sanitize(html, {
  WHOLE_DOCUMENT: true,
  ADD_TAGS: ["iframe", "link", "style"],
  ADD_ATTR: ["style", "src", "allow", "target", "rel", "class"],
});
console.log(out);
