// The demo on Callie's page. Each choice changes the block the way the HTML
// under it says to, so what you copy is what you saw.

const demo = document.getElementById("demo");
const controls = demo.querySelector(".controls");
const stage = demo.querySelector(".stage");
const write = demo.querySelector(".write");
const written = document.getElementById("written");
const copy = document.getElementById("copy");

const SIZES = {
	text: "Python is a 6 MB download.",
	figure: "NumPy and Matplotlib add 13 MB.",
	pytorch:
		"PyTorch adds 47 MB. It's an unofficial build, so call it an experiment.",
};

/** Bartleby's accents, as one line of CSS each. Teal is Callie's default. */
const ACCENTS = {
	blue: "light-dark(#2e6ab0, #8fbceb)",
	coral: "light-dark(#b9472a, #f4a28a)",
	moss: "light-dark(#477330, #a8cf8f)",
	teal: "",
	plum: "light-dark(#844c9e, #cda6dd)",
};

/** The CSS files in looks/, which are also what you'd copy. */
const LOOKS = { "": "" };
for (const name of ["docs", "jupiter", "bare"]) {
	const response = await fetch(`looks/${name}.css`);
	LOOKS[name] = (await response.text()).trim().replaceAll("\t", "  ");
}

const style = document.head.appendChild(document.createElement("style"));
const lines = (text) => (text ? text.split("\n").length : 0);
const indent = (text) => text.replace(/^(?=.)/gm, "  ");
/** Python as it has to be written in HTML. */
const escaped = (code) => code.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** What you'd write to get a block. */
function html(block, css, code) {
	const attributes = ["packages", "bare", "theme"]
		.filter((name) => block.hasAttribute(name))
		.map((name) => {
			const value = block.getAttribute(name);
			return value ? ` ${name}="${value}"` : ` ${name}`;
		})
		.join("");
	return [
		'<script type="module" src="callie/callie.js"></script>',
		css && `<style>\n${indent(css)}\n</style>`,
		`<callie-py${attributes}>\n${indent(escaped(code))}\n</callie-py>`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/** The HTML that Copy gives you. The page leaves out all but the code's first line. */
let whole = "";

/** Shows the HTML, and lights up the lines that weren't there before. */
function show(text) {
	const before = new Set(written.textContent.split("\n"));
	const first = written.textContent === "";
	written.replaceChildren(
		...text.split("\n").flatMap((line) => {
			const row = document.createElement("span");
			if (!first && line.trim() && !before.has(line)) row.className = "new";
			row.textContent = line;
			return [row, "\n"];
		}),
	);
}

function update() {
	const [example, look, accent, theme] = [
		"example",
		"look",
		"accent",
		"theme",
	].map((name) => controls.querySelector(`[name="${name}"]:checked`).value);
	const css =
		LOOKS[look] ||
		(ACCENTS[accent] &&
			`callie-py {\n  --callie-accent: ${ACCENTS[accent]};\n}`);
	style.textContent = css.replaceAll("callie-py", "#demo callie-py");
	stage.dataset.theme = theme;
	controls.querySelector(".accents").disabled = look !== "";
	document.getElementById("size").textContent = SIZES[example];
	for (const block of stage.querySelectorAll("callie-py")) {
		block.hidden = block.id !== `example-${example}`;
		block.toggleAttribute("bare", look === "bare");
		if (theme) block.setAttribute("theme", theme);
		else block.removeAttribute("theme");
		if (block.hidden) continue;
		const code = block.querySelector("pre code").textContent.trim();
		whole = html(block, css, code);
		show(html(block, css, `${code.split("\n", 1)}\n…`));
	}
}

for (const input of controls.querySelectorAll("[name=look]"))
	input.parentElement.querySelector("small").textContent = input.value
		? `${lines(LOOKS[input.value])} lines of CSS`
		: "no CSS";

controls.addEventListener("change", update);
copy.addEventListener("click", async () => {
	await navigator.clipboard.writeText(whole);
	copy.textContent = "Copied";
	setTimeout(() => {
		copy.textContent = "Copy";
	}, 2000);
});

controls.hidden = write.hidden = false;
update();
