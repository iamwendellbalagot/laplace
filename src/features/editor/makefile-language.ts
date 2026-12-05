import type { languages } from "monaco-editor";

export const MAKEFILE_LANGUAGE_ID = "makefile";

interface MonacoLike {
  languages: {
    getLanguages: () => { id: string }[];
    register: (language: languages.ILanguageExtensionPoint) => void;
    setLanguageConfiguration: (
      languageId: string,
      configuration: languages.LanguageConfiguration,
    ) => void;
    setMonarchTokensProvider: (
      languageId: string,
      language: languages.IMonarchLanguage,
    ) => void;
  };
}

const MAKE_DIRECTIVES = [
  "define",
  "endef",
  "undefine",
  "ifdef",
  "ifndef",
  "ifeq",
  "ifneq",
  "else",
  "endif",
  "include",
  "sinclude",
  "override",
  "export",
  "unexport",
  "vpath",
];

/** Register a minimal Makefile grammar once per Monaco instance. Monaco ships none. */
export function registerMakefileLanguage(monaco: MonacoLike): void {
  if (
    monaco.languages.getLanguages().some((l) => l.id === MAKEFILE_LANGUAGE_ID)
  ) {
    return;
  }

  monaco.languages.register({
    id: MAKEFILE_LANGUAGE_ID,
    extensions: [".mk"],
    filenames: ["Makefile", "makefile", "GNUmakefile"],
  });
  monaco.languages.setLanguageConfiguration(MAKEFILE_LANGUAGE_ID, {
    comments: { lineComment: "#" },
    brackets: [
      ["(", ")"],
      ["{", "}"],
    ],
  });
  monaco.languages.setMonarchTokensProvider(MAKEFILE_LANGUAGE_ID, {
    tokenPostfix: ".makefile",
    directives: MAKE_DIRECTIVES,
    tokenizer: {
      root: [
        [/^\t.*$/, "string"],
        [/#.*$/, "comment"],
        [/^[A-Za-z_][\w.-]*(?=\s*[:+?!]?=)/, "identifier"],
        [/^[^\s:#=]+(?=\s*:(?!=))/, "type"],
        [
          /[A-Za-z_]\w*/,
          { cases: { "@directives": "keyword", "@default": "" } },
        ],
        [/\$\([^)]*\)|\$\{[^}]*\}|\$[@<^+?*%]/, "identifier"],
        [/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'/, "string"],
      ],
    },
  });
}
