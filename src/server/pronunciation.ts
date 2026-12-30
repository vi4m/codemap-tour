// Match complete words, including common Polish inflections. Keep the caption
// and the source citation in their original spelling.
export function speechText(language: string, text: string) {
  if (language.split("-")[0] !== "pl") return text;
  return text
    .replace(
      /(?<![\p{L}\p{N}_])playbook(?=(?:a|i|u|iem|ów|ami|ach|om)?(?![\p{L}\p{N}_]))/giu,
      "plejbuk",
    )
    .replace(
      /(?<![\p{L}\p{N}_])pull[ -]request(?=(?:u|y|em|ów|ami|ach|om)?(?![\p{L}\p{N}_]))/giu,
      "pul rikłest",
    )
    .replace(/\bpull[ -]requeście\b/gi, "pul rikłeście")
    .replace(/\bMarkdown(?=a?\b|ie\b|em\b)/gi, "markdałn")
    .replace(/\bREADME\b/gi, "ridmi")
    .replace(/\bmaintenance\b/gi, "mejntenens")
    .replace(/\bincident\b/gi, "insydent")
    .replace(/\bJSON\b/g, "dżejson")
    .replace(/\bYAML\b/g, "jaml")
    .replace(/\bMCP\b/g, "em ce pe")
    .replace(/\bPR\b/g, "pe er");
}
