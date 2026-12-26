#!/usr/bin/env python3
"""
Parse Project Gutenberg #15114 LaTeX source (George Boole's
"An Investigation of the Laws of Thought") into structured JSON and SQLite FTS5.
"""

import json
import os
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEX_PATH = ROOT / "data" / "sources" / "15114-t.tex"
JSON_PATH = ROOT / "data" / "book.json"
DB_PATH = ROOT / "data" / "boole.db"

ROMAN = [
    "", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
    "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX",
    "XXI", "XXII"
]

CHAPTER_META = [
    {"id": "preface", "num": 0, "roman": "Preface", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Preface", "full_title": "Preface (Cork, Nov. 30th, 1853)", "first_perusal": True, "summary": "Boole outlines the scope of his treatise, distinguishing it from his 1847 Mathematical Analysis of Logic, recommending preparatory readings, and noting Chapters X, XIV, and XIX may be omitted on a first perusal."},
    {"id": "note", "num": -1, "roman": "Note", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Author's Note", "full_title": "Note on Absolute Probabilities & Prop. IV", "first_perusal": True, "summary": "Boole clarifies the meaning of 'absolute probabilities' in Prop. II (p. 261) and restates the axiomatic principle of Prop. IV for conditional probabilities."},
    {"id": "ch1", "num": 1, "roman": "I", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Nature and Design of this Work", "full_title": "Nature and Design of this Work", "first_perusal": True, "summary": "Introduces the grand design: discovering the mathematical laws of human reasoning, expressing Logic as a Calculus, applying it to Probabilities, and deducing intimations about the constitution of the human mind."},
    {"id": "ch2", "num": 2, "roman": "II", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Signs and their Laws", "full_title": "Of Signs in General, and of the Signs Appropriate to the Science of Logic in Particular; also of the Laws to which that Class of Signs are Subject", "first_perusal": True, "summary": "Defines signs as arbitrary marks with fixed interpretations; introduces literal symbols (x, y, z), operations (+, −, ×), identity (=), commutativity (xy = yx), distributivity, and the fundamental index law x² = x."},
    {"id": "ch3", "num": 3, "roman": "III", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Derivation of the Laws", "full_title": "Derivation of the Laws of the Symbols of Logic from the Laws of the Operations of the Human Mind", "first_perusal": True, "summary": "Derives logical laws from mental acts of selection within a Universe of Discourse; interprets 0 as Nothing and 1 as the Universe; derives 1 − x as the contrary class and shows Aristotle's Principle of Contradiction is x(1 − x) = 0 (the Law of Duality)."},
    {"id": "ch4", "num": 4, "roman": "IV", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Division of Propositions", "full_title": "Of the Division of Propositions into the Two Classes of 'Primary' and 'Secondary;' of the Characteristic Properties of those Classes, and of the Laws of the Expression of Primary Propositions", "first_perusal": True, "summary": "Distinguishes Primary (relations among things) from Secondary (relations among propositions) propositions; establishes rules for translating categorical propositions using the indefinite class symbol v."},
    {"id": "ch5", "num": 5, "roman": "V", "part": 1, "part_title": "Part I: Foundations of Symbolic Logic", "short_title": "Principles of Symbolic Reasoning", "full_title": "Of the Fundamental Principles of Symbolical Reasoning, and of the Expansion or Development of Expressions Involving Logical Symbols", "first_perusal": True, "summary": "Justifies uninterpretable intermediate algebraic steps (by analogy to √−1); proves Boole's Expansion / Development Theorem f(x) = f(1)x + f(0)(1 − x) and the orthogonality properties of constituents."},
    {"id": "ch6", "num": 6, "roman": "VI", "part": 2, "part_title": "Part II: Interpretation, Elimination & Reduction", "short_title": "Of Interpretation", "full_title": "Of the General Interpretation of Logical Equations, and the Resulting Analysis of Propositions. Also, of the Condition of Interpretability of Logical Functions", "first_perusal": True, "summary": "Establishes the canons of interpretation for coefficients 1 (all), 0 (none), 0/0 (indefinite: some, none, or all), and 1/0 or other constants (constituent = 0); proves V(1 − V) = 0 as the condition of interpretability; analyzes 'clean beasts' and responsible beings."},
    {"id": "ch7", "num": 7, "roman": "VII", "part": 2, "part_title": "Part II: Interpretation, Elimination & Reduction", "short_title": "Of Elimination", "full_title": "On Elimination", "first_perusal": True, "summary": "Proves the general elimination theorem: eliminating x from f(x) = 0 yields f(1)f(0) = 0, allowing elimination of any number of middle terms from any number of logical equations; applies it to Senior's definition of wealth."},
    {"id": "ch8", "num": 8, "roman": "VIII", "part": 2, "part_title": "Part II: Interpretation, Elimination & Reduction", "short_title": "Of Reduction", "full_title": "On the Reduction of Systems of Propositions", "first_perusal": True, "summary": "Presents two methods for combining any system of logical equations V₁=0, V₂=0,... into a single equivalent equation: arbitrary multipliers and the sum-of-squares method V₁² + V₂² + ... = 0."},
    {"id": "ch9", "num": 9, "roman": "IX", "part": 2, "part_title": "Part II: Interpretation, Elimination & Reduction", "short_title": "Methods of Abbreviation", "full_title": "On Certain Methods of Abbreviation", "first_perusal": True, "summary": "Introduces algebraic shortcuts (rejecting superfluous class terms, factoring during elimination, and decomposing via Et + E'(1−t) = 0); analyzes Aristotle's Nicomachean Ethics definition of virtue and zoological classification."},
    {"id": "ch10", "num": 10, "roman": "X", "part": 2, "part_title": "Part II: Interpretation, Elimination & Reduction", "short_title": "Conditions of a Perfect Method", "full_title": "Of the Conditions of a Perfect Method", "first_perusal": False, "summary": "Explores reducing any system to V = 0 where V(1 − V) = 0 identically, defining independence of premises and showing how development alone can supersede elimination. (Optional on first perusal.)"},
    {"id": "ch11", "num": 11, "roman": "XI", "part": 3, "part_title": "Part III: Secondary Propositions & Philosophical Analysis", "short_title": "Of Secondary Propositions", "full_title": "Of Secondary Propositions, and of the Principles of their Symbolical Expression", "first_perusal": True, "summary": "Extends the calculus to propositions about propositions (conditionals, disjunctions) via the notion of Time: 1 represents eternity (all time), 0 no time, x the time during which X is true."},
    {"id": "ch12", "num": 12, "roman": "XII", "part": 3, "part_title": "Part III: Secondary Propositions & Philosophical Analysis", "short_title": "Methods in Secondary Propositions", "full_title": "Of the Methods and Processes to be Adopted in the Treatment of Secondary Propositions", "first_perusal": True, "summary": "Applies elimination and development to secondary propositions; analyzes Cicero's De Fato (Fabius and the Dogstar) and Plato's Republic Book II proof of the immutability of the Divine Nature."},
    {"id": "ch13", "num": 13, "roman": "XIII", "part": 3, "part_title": "Part III: Secondary Propositions & Philosophical Analysis", "short_title": "Clarke and Spinoza", "full_title": "Analysis of a Portion of Dr. Samuel Clarke's 'Demonstration of the Being and Attributes of God,' and of a Portion of the 'Ethica Ordine Geometrico Demonstrata' of Spinoza", "first_perusal": True, "summary": "Symbolically dissects the logical structure, hidden premises, and material vs. formal validity of Samuel Clarke's cosmological arguments and Benedict Spinoza's geometric Ethics."},
    {"id": "ch14", "num": 14, "roman": "XIV", "part": 3, "part_title": "Part III: Secondary Propositions & Philosophical Analysis", "short_title": "Example of Analysis", "full_title": "Example of the Analysis of a System of Equations by the Method of Reduction to a Single Equivalent Equation V = 0, wherein V Satisfies the Condition V(1 − V) = 0", "first_perusal": False, "summary": "Worked demonstration of Chapter X's perfect-method reduction applied to Clarke's argument on matter, gravitation, and motion. (Optional on first perusal.)"},
    {"id": "ch15", "num": 15, "roman": "XV", "part": 3, "part_title": "Part III: Secondary Propositions & Philosophical Analysis", "short_title": "Of the Aristotelian Logic", "full_title": "The Aristotelian Logic and its Modern Extensions, Examined by the Method of this Treatise", "first_perusal": True, "summary": "Derives all classical laws of conversion and syllogism as special cases of Boolean elimination, showing Aristotelian syllogistic is a partial, non-fundamental fragment of a broader deductive calculus."},
    {"id": "ch16", "num": 16, "roman": "XVI", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Of the Theory of Probabilities", "full_title": "On the Theory of Probabilities", "first_perusal": True, "summary": "Reviews the foundations of probability from Pascal and Laplace to Donkin, bridging event frequencies and the probability of truth of propositions, and identifying the need for a logical basis."},
    {"id": "ch17", "num": 17, "roman": "XVII", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "General Method in Probabilities", "full_title": "Demonstration of a General Method for the Solution of Problems in the Theory of Probabilities", "first_perusal": True, "summary": "Establishes Boole's General Method: express the target event w as a logical development of data events, then transition from Logic to Algebra via V_s/p = V_t/q = V and Prob. w = (A + cC)/V."},
    {"id": "ch18", "num": 18, "roman": "XVIII", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Elementary Illustrations", "full_title": "Elementary Illustrations of the General Method in Probabilities", "first_perusal": True, "summary": "Applies the general probability method to thunder and hail, witness testimony, public health (fever/cholera), hypothetical syllogisms with uncertain premises, and symmetric event systems."},
    {"id": "ch19", "num": 19, "roman": "XIX", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Of Statistical Conditions", "full_title": "Of Statistical Conditions", "first_perusal": False, "summary": "Derives Boole-Fréchet probability bounds (major and minor numerical limits) and consistency inequalities among statistical data, ensuring unique valid roots. (Optional on first perusal.)"},
    {"id": "ch20", "num": 20, "roman": "XX", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Problems on Causes", "full_title": "Problems Relating to the Connexion of Causes and Effects", "first_perusal": True, "summary": "Solves complex causal probability problems without assuming mutually exclusive causes, including Boole's challenge problem, permanent causes, and critiques of Laplace's rule of succession and planetary inclinations."},
    {"id": "ch21", "num": 21, "roman": "XXI", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Probability of Judgments", "full_title": "Particular Application of the Previous General Method to the Question of the Probability of Judgments", "first_perusal": True, "summary": "Analyzes jury verdicts and deliberative assemblies (Poisson, Condorcet, Laplace, Cournot), proving that raw voting records alone cannot determine individual accuracy without supplementary hypotheses."},
    {"id": "ch22", "num": 22, "roman": "XXII", "part": 4, "part_title": "Part IV: Theory of Probabilities & Constitution of the Intellect", "short_title": "Constitution of the Intellect", "full_title": "On the Nature of Science, and the Constitution of the Intellect", "first_perusal": True, "summary": "Concluding philosophical synthesis: the mathematical laws of thought govern right reasoning (distinct from physical necessity because error is possible), connecting unity/duality to ancient philosophy, education, and human purpose."},
]


def extract_balanced(text, start_idx):
    """Given index of '{', return (content, end_idx_after_closing_brace)."""
    if start_idx >= len(text) or text[start_idx] != '{':
        return "", start_idx
    depth = 0
    i = start_idx
    while i < len(text):
        ch = text[i]
        if ch == '\\' and i + 1 < len(text):
            i += 2
            continue
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                return text[start_idx + 1:i], i + 1
        i += 1
    return text[start_idx + 1:], len(text)


def extract_footnotes(text):
    """Extract \\footnote{...} calls into a list and replace with superscript markers."""
    footnotes = []
    out = []
    i = 0
    n = len(text)
    while i < n:
        if text.startswith("\\footnote{", i):
            content, end_i = extract_balanced(text, i + len("\\footnote"))
            idx = len(footnotes) + 1
            footnotes.append(clean_latex_fragment(content))
            out.append(f"[fn:{idx}]")
            i = end_i
        else:
            out.append(text[i])
            i += 1
    return "".join(out), footnotes


def clean_math(m):
    """Normalize LaTeX math block so KaTeX renders it cleanly."""
    m = m.replace("\\displaystyle", "")
    m = re.sub(r"\\label\{[^}]*\}", "", m)
    m = re.sub(r"\\tag\{([^}]*)\}", r"\\quad (\1)", m)
    m = re.sub(r"\\nonumber\b", "", m)
    m = re.sub(r"\\hspace\*?\{[^}]*\}", " ", m)
    m = re.sub(r"\\vspace\*?\{[^}]*\}", " ", m)
    m = re.sub(r"\\quad\s*", r"\\quad ", m)
    m = re.sub(r"\\textrm\{([^}]*)\}", r"\\text{\1}", m)
    m = re.sub(r"\\mbox\{([^}]*)\}", r"\\text{\1}", m)
    m = m.replace("\\&", "&")
    # Convert \begin{eqnarray*} ... \end{eqnarray*} to aligned
    m = re.sub(r"\\begin\{eqnarray\*?\}", r"\\begin{aligned}", m)
    m = re.sub(r"\\end\{eqnarray\*?\}", r"\\end{aligned}", m)
    m = re.sub(r"\\begin\{align\*?\}", r"\\begin{aligned}", m)
    m = re.sub(r"\\end\{align\*?\}", r"\\end{aligned}", m)
    m = re.sub(r"\\begin\{equation\*?\}", "", m)
    m = re.sub(r"\\end\{equation\*?\}", "", m)
    m = re.sub(r"\\begin\{gather\*?\}", r"\\begin{gathered}", m)
    m = re.sub(r"\\end\{gather\*?\}", r"\\end{gathered}", m)
    m = re.sub(r"\\begin\{array\}\{[^}]*\}", r"\\begin{aligned}", m)
    m = re.sub(r"\\end\{array\}", r"\\end{aligned}", m)
    # Fix Boole's custom macros if any
    m = m.replace("\\geq", "\\ge").replace("\\leq", "\\le")
    m = re.sub(r"\\stackrel\{=\}\{<\}", r"\\le", m)
    m = re.sub(r"\\stackrel\{=\}\{>\}", r"\\ge", m)
    return m.strip()


def clean_latex_fragment(s):
    """Convert LaTeX prose with embedded math into clean markdown-ish text preserving $...$ and $$...$$."""
    # Remove comments (unescaped %)
    s = re.sub(r"(?<!\\)%[^\n]*", "", s)

    # Protect math environments first
    math_blocks = []

    def store_display(match):
        inner = clean_math(match.group(1))
        if not inner:
            return ""
        idx = len(math_blocks)
        math_blocks.append(("display", inner))
        return f"\n\n@@MATH{idx}@@\n\n"

    def store_inline(match):
        inner = clean_math(match.group(1))
        if not inner:
            return ""
        idx = len(math_blocks)
        math_blocks.append(("inline", inner))
        return f"@@MATH{idx}@@"

    # Display math environments
    for env in ["equation", "equation*"]:
        pat = re.compile(r"\\begin\{" + re.escape(env) + r"\}(.*?)\\end\{" + re.escape(env) + r"\}", re.S)
        s = pat.sub(lambda m: store_display(m), s)

    for env in ["align", "align*", "eqnarray", "eqnarray*"]:
        pat = re.compile(r"\\begin\{" + re.escape(env) + r"\}(.*?)\\end\{" + re.escape(env) + r"\}", re.S)
        def _store_aligned(m):
            inner = clean_math(m.group(1))
            inner = re.sub(r"&\s*=\s*&", "&=", inner)
            inner = re.sub(r"&\s*([^&\n]+?)\s*&", r"&\1", inner)
            if not inner:
                return ""
            if not inner.startswith("\\begin{aligned}"):
                inner = "\\begin{aligned}\n" + inner + "\n\\end{aligned}"
            idx = len(math_blocks)
            math_blocks.append(("display", inner))
            return f"\n\n@@MATH{idx}@@\n\n"
        s = pat.sub(_store_aligned, s)

    for env in ["gather", "gather*"]:
        pat = re.compile(r"\\begin\{" + re.escape(env) + r"\}(.*?)\\end\{" + re.escape(env) + r"\}", re.S)
        def _store_gathered(m):
            inner = clean_math(m.group(1))
            if not inner:
                return ""
            if not inner.startswith("\\begin{gathered}"):
                inner = "\\begin{gathered}\n" + inner + "\n\\end{gathered}"
            idx = len(math_blocks)
            math_blocks.append(("display", inner))
            return f"\n\n@@MATH{idx}@@\n\n"
        s = pat.sub(_store_gathered, s)

    s = re.sub(r"\\\[(.*?)\\\]", store_display, s, flags=re.S)
    s = re.sub(r"\$\$(.*?)\$\$", store_display, s, flags=re.S)
    # Inline math $...$
    s = re.sub(r"(?<!\\)\$([^$\n]+?)(?<!\\)\$", store_inline, s)

    # Handle structural environments
    s = re.sub(r"\\begin\{center\}(.*?)\\end\{center\}", lambda m: "\n\n**" + m.group(1).strip() + "**\n\n", s, flags=re.S)
    s = re.sub(r"\\begin\{quote\}(.*?)\\end\{quote\}", lambda m: "\n\n> " + m.group(1).strip() + "\n\n", s, flags=re.S)
    s = re.sub(r"\\begin\{quotation\}(.*?)\\end\{quotation\}", lambda m: "\n\n> " + m.group(1).strip() + "\n\n", s, flags=re.S)
    s = re.sub(r"\\begin\{verse\}(.*?)\\end\{verse\}", lambda m: "\n\n> " + m.group(1).strip() + "\n\n", s, flags=re.S)
    s = re.sub(r"\\begin\{enumerate\}|\\end\{enumerate\}|\\begin\{itemize\}|\\end\{itemize\}|\\begin\{description\}|\\end\{description\}", "\n", s)
    s = re.sub(r"\\item\[([^\]]*)\]", r"\n- **\1** ", s)
    s = re.sub(r"\\item\b", "\n- ", s)

    # Tables / tabular -> clean lines
    s = re.sub(r"\\begin\{tabular\}\{[^}]*\}", "\n", s)
    s = re.sub(r"\\end\{tabular\}", "\n", s)
    s = re.sub(r"\\begin\{table\}(\[[^\]]*\])?|\\end\{table\}", "\n", s)
    s = re.sub(r"\\hline|\\cline\{[^}]*\}|\\multicolumn\{[^}]*\}\{[^}]*\}", "", s)

    # Handle Greek text blocks
    s = re.sub(r"\\textgreek\{([^}]*)\}", r"\1", s)
    s = re.sub(r"\\selectlanguage\{[^}]*\}", "", s)

    # Text styling commands
    for _ in range(3):
        s = re.sub(r"\\textit\{([^{}]*)\}", r"*\1*", s)
        s = re.sub(r"\\emph\{([^{}]*)\}", r"*\1*", s)
        s = re.sub(r"\\textbf\{([^{}]*)\}", r"**\1**", s)
        s = re.sub(r"\\textsc\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\textsf\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\textrm\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\textsuperscript\{([^{}]*)\}", r"^\1", s)
        s = re.sub(r"\\underline\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\mbox\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\Propn\[([^\]]*)\]", r"\n\n**\1**\n\n", s)

    # Accents & special characters
    replacements = [
        ("\\`{a}", "à"), ("\\'{e}", "é"), ("\\`{e}", "è"), ("\\^{e}", "ê"), ("\\'{a}", "á"),
        ("\\^{a}", "â"), ("\\^{o}", "ô"), ("\\^{i}", "î"), ("\\`{u}", "ù"),
        ("\\`a", "à"), ("\\'e", "é"), ("\\`e", "è"), ("\\^e", "ê"), ("\\'a", "á"),
        ("\\^a", "â"), ("\\^o", "ô"), ("\\^i", "î"), ("\\`u", "ù"), ("\\c{c}", "ç"),
        ("\\ae", "æ"), ("\\oe", "œ"), ("\\AE", "Æ"), ("\\OE", "Œ"),
        ("\\&", "&"), ("\\%", "%"), ("\\$", "$"), ("\\_", "_"), ("\\#", "#"),
        ("\\{", "{"), ("\\}", "}"),
        ("\\ldots", "…"), ("\\dots", "…"), ("\\cdots", "⋯"),
        ("\\---", "—"), ("---", "—"), ("--", "–"),
        ("``", "“"), ("''", "”"), ("`", "‘"),
        ("\\,", " "), ("\\;", " "), ("\\:", " "), ("\\!", ""), ("~", " "),
        ("\\\\", "\n"),
    ]
    for old, new in replacements:
        s = s.replace(old, new)

    # Remove remaining layout commands
    s = re.sub(r"\\(noindent|indent|bigskip|medskip|smallskip|newpage|clearpage|pagebreak|linebreak|hfill|vfill|centering|raggedright|raggedleft|large|Large|LARGE|small|footnotesize|normalsize|tiny|huge|Huge|bf|it|rm|sc|sf|sl|tt)\b", "", s)
    s = re.sub(r"\\(hspace|vspace|vskip|hskip|addtocounter|setcounter|pagestyle|thispagestyle|markboth|markright|label|ref|pageref|phantom)\*?\{[^}]*\}", "", s)
    s = re.sub(r"\\(hspace|vspace|vskip|hskip)\s*[0-9.\-]+[a-z]+", "", s)
    s = re.sub(r"\\[a-zA-Z]+\*?(\[[^\]]*\])?", "", s)
    # Clean stray braces
    s = s.replace("{", "").replace("}", "")

    # Collapse whitespace cleanly while preserving paragraph breaks
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r" *\n *", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    # Join single line breaks inside paragraphs (except list items / blockquotes / math)
    lines = s.split("\n")
    joined = []
    buf = []
    for line in lines:
        stripped = line.strip()
        if not stripped:
            if buf:
                joined.append(" ".join(buf))
                buf = []
        elif stripped.startswith(("- ", "> ", "@@MATH", "**")):
            if buf:
                joined.append(" ".join(buf))
                buf = []
            joined.append(stripped)
        else:
            buf.append(stripped)
    if buf:
        joined.append(" ".join(buf))
    s = "\n\n".join(joined)

    # Restore math blocks
    for idx, (kind, inner) in enumerate(math_blocks):
        if kind == "display":
            s = s.replace(f"@@MATH{idx}@@", f"$$\n{inner}\n$$")
        else:
            s = s.replace(f"@@MATH{idx}@@", f"${inner}$")

    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def to_plain_text(md_text):
    """Strip markdown and LaTeX symbols for clean FTS5 indexing."""
    p = re.sub(r"\$\$(.*?)\$\$", r" \1 ", md_text, flags=re.S)
    p = re.sub(r"\$([^$]+)\$", r" \1 ", p)
    p = re.sub(r"\\[a-zA-Z]+", " ", p)
    p = re.sub(r"[*_`>{}\[\]]", " ", p)
    p = re.sub(r"\[fn:\d+\]", "", p)
    p = re.sub(r"\s+", " ", p)
    return p.strip()


def split_into_sections(raw_body, is_numbered_chapter=True):
    """Split a chapter's raw LaTeX body into numbered articles (§1, §2, ...)."""
    if not is_numbered_chapter:
        # Preface or Note: split by blank lines into paragraphs
        body_no_fn, fns = extract_footnotes(raw_body)
        cleaned = clean_latex_fragment(body_no_fn)
        paras = [p.strip() for p in cleaned.split("\n\n") if p.strip() and len(p.strip()) > 15]
        sections = []
        for idx, p in enumerate(paras, 1):
            sections.append({
                "section_num": idx,
                "heading": "",
                "content": p,
                "plain_text": to_plain_text(p),
                "footnotes": fns if idx == len(paras) else [],
            })
        return sections

    # Find numbered article starts: newline(s) + optional \noindent + optional $ + digits + optional $ + '.' + space
    pattern = re.compile(r"(?:^|\n+)(?:\\noindent\s*)?\$?(\d{1,2})\$?\.\s+")
    matches = list(pattern.finditer(raw_body))

    # Filter matches so section numbers are monotonically increasing (1, 2, 3...)
    # ignoring sub-lists like "1. Virtue is..." inside an example when section_num already passed it
    valid = []
    expected = 1
    for m in matches:
        num = int(m.group(1))
        if num == expected:
            valid.append((num, m.start(), m.end()))
            expected += 1
        elif num == expected + 1 and expected > 1:
            # Occasionally a number is missed in OCR/TeX or inline
            valid.append((num, m.start(), m.end()))
            expected = num + 1

    if not valid:
        body_no_fn, fns = extract_footnotes(raw_body)
        cleaned = clean_latex_fragment(body_no_fn)
        return [{
            "section_num": 1,
            "heading": "",
            "content": cleaned,
            "plain_text": to_plain_text(cleaned),
            "footnotes": fns,
        }]

    sections = []
    for i, (sec_num, start, end) in enumerate(valid):
        # Look backwards slightly for a Proposition / Form / Class heading belonging to this section
        prev_end = valid[i - 1][2] if i > 0 else 0
        next_start = valid[i + 1][1] if i + 1 < len(valid) else len(raw_body)
        chunk = raw_body[start:next_start].strip()

        # Remove leading "N. " or "$N$. " since we store section_num separately
        chunk = re.sub(r"^(?:\\noindent\s*)?\$?" + str(sec_num) + r"\$?\.\s+", "", chunk, count=1)

        # Check if chunk ends with a centered Proposition header that actually belongs to the NEXT section
        heading = ""
        if i == 0 and start > 0:
            preamble_chunk = raw_body[:start].strip()
            if preamble_chunk and len(preamble_chunk) < 400:
                h_clean = clean_latex_fragment(preamble_chunk)
                if h_clean:
                    heading = h_clean.replace("**", "").strip()

        body_no_fn, fns = extract_footnotes(chunk)
        cleaned = clean_latex_fragment(body_no_fn)
        sections.append({
            "section_num": sec_num,
            "heading": heading,
            "content": cleaned,
            "plain_text": to_plain_text(cleaned),
            "footnotes": fns,
        })
    return sections


def parse_tex():
    raw = TEX_PATH.read_text(encoding="utf-8", errors="replace")

    # Strip everything before \begin{document} and after \end{document} or Gutenberg end
    doc_start = raw.find("\\begin{document}")
    if doc_start != -1:
        raw = raw[doc_start + len("\\begin{document}"):]
    end_marker = raw.find("THE END.")
    if end_marker != -1:
        raw = raw[:end_marker]

    # Locate all \chapter[...] commands
    chap_pat = re.compile(r"\\chapter\[([^\]]*)\]\s*\{")
    positions = []
    for m in chap_pat.finditer(raw):
        title_opt = m.group(1).strip()
        title_arg, end_i = extract_balanced(raw, m.end() - 1)
        positions.append((m.start(), end_i, title_opt, title_arg))

    chapters = []
    # Map positions to our CHAPTER_META
    # Skip CONTENTS.
    filtered = []
    for idx, (s, e, opt, arg) in enumerate(positions):
        next_s = positions[idx + 1][0] if idx + 1 < len(positions) else len(raw)
        body = raw[e:next_s]
        if "CONTENTS" in opt.upper():
            continue
        filtered.append((opt, arg, body))

    print(f"Found {len(filtered)} chapter blocks (expected {len(CHAPTER_META)})")

    for i, meta in enumerate(CHAPTER_META):
        if i >= len(filtered):
            break
        opt, arg, body = filtered[i]
        # Clean stray \begin{center}\textsc{PREFACE.}...\end{center} at top of Preface/Note
        if meta["id"] in ("preface", "note"):
            body = re.sub(r"^\s*\\begin\{center\}.*?\\end\{center\}", "", body, count=1, flags=re.S)
            body = re.sub(r"\\thispagestyle\{[^}]*\}", "", body)
            sections = split_into_sections(body, is_numbered_chapter=False)
        else:
            sections = split_into_sections(body, is_numbered_chapter=True)

        word_count = sum(len(sec["plain_text"].split()) for sec in sections)
        chapters.append({
            **meta,
            "order": i,
            "reference": f"Ch. {meta['roman']}" if meta["num"] > 0 else meta["short_title"],
            "section_count": len(sections),
            "word_count": word_count,
            "est_minutes": max(2, round(word_count / 190)),
            "sections": sections,
        })

    return chapters


def build_sqlite(chapters):
    if DB_PATH.exists():
        DB_PATH.unlink()
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.executescript("""
        CREATE TABLE chapters (
            id TEXT PRIMARY KEY,
            num INTEGER NOT NULL,
            roman TEXT NOT NULL,
            ord INTEGER NOT NULL,
            part INTEGER NOT NULL,
            part_title TEXT NOT NULL,
            short_title TEXT NOT NULL,
            full_title TEXT NOT NULL,
            reference TEXT NOT NULL,
            first_perusal INTEGER NOT NULL,
            summary TEXT NOT NULL,
            section_count INTEGER NOT NULL,
            word_count INTEGER NOT NULL,
            est_minutes INTEGER NOT NULL
        );

        CREATE TABLE sections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chapter_id TEXT NOT NULL,
            chapter_num INTEGER NOT NULL,
            chapter_roman TEXT NOT NULL,
            section_num INTEGER NOT NULL,
            reference TEXT NOT NULL UNIQUE,
            heading TEXT NOT NULL,
            content TEXT NOT NULL,
            plain_text TEXT NOT NULL,
            footnotes_json TEXT NOT NULL,
            FOREIGN KEY (chapter_id) REFERENCES chapters(id)
        );

        CREATE VIRTUAL TABLE sections_fts USING fts5(
            reference,
            chapter_title,
            plain_text,
            content='',
            tokenize='porter unicode61'
        );

        CREATE TABLE local_progress (
            device_id TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE answer_cache (
            key TEXT PRIMARY KEY,
            answer TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE ask_usage (
            client TEXT NOT NULL,
            date TEXT NOT NULL,
            count INTEGER NOT NULL,
            PRIMARY KEY (client, date)
        );
    """)

    for ch in chapters:
        cur.execute(
            """INSERT INTO chapters
               (id, num, roman, ord, part, part_title, short_title, full_title, reference, first_perusal, summary, section_count, word_count, est_minutes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                ch["id"], ch["num"], ch["roman"], ch["order"], ch["part"], ch["part_title"],
                ch["short_title"], ch["full_title"], ch["reference"], 1 if ch["first_perusal"] else 0,
                ch["summary"], ch["section_count"], ch["word_count"], ch["est_minutes"]
            )
        )
        for sec in ch["sections"]:
            ref = f"Ch. {ch['roman']} §{sec['section_num']}" if ch["num"] > 0 else f"{ch['short_title']} §{sec['section_num']}"
            sec["reference"] = ref
            cur.execute(
                """INSERT INTO sections
                   (chapter_id, chapter_num, chapter_roman, section_num, reference, heading, content, plain_text, footnotes_json)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    ch["id"], ch["num"], ch["roman"], sec["section_num"], ref,
                    sec["heading"], sec["content"], sec["plain_text"],
                    json.dumps(sec["footnotes"], ensure_ascii=False)
                )
            )
            row_id = cur.lastrowid
            cur.execute(
                "INSERT INTO sections_fts (rowid, reference, chapter_title, plain_text) VALUES (?, ?, ?, ?)",
                (row_id, ref, ch["short_title"], sec["plain_text"])
            )

    conn.commit()
    conn.close()


def main():
    chapters = parse_tex()
    JSON_PATH.write_text(json.dumps({"title": "An Investigation of the Laws of Thought", "author": "George Boole, LL.D.", "year": 1854, "chapters": chapters}, ensure_ascii=False, indent=2), encoding="utf-8")
    build_sqlite(chapters)
    total_secs = sum(c["section_count"] for c in chapters)
    total_words = sum(c["word_count"] for c in chapters)
    print(f"Parsed {len(chapters)} chapters, {total_secs} sections, {total_words:,} words.")
    for c in chapters:
        print(f"  {c['reference']:14s} | {c['short_title'][:34]:34s} | {c['section_count']:2d} secs | {c['word_count']:6d} words")


if __name__ == "__main__":
    main()
