import math
import re
from collections import Counter
from dataclasses import dataclass


TOKEN_RE = re.compile(r"[\w’'-]+", re.UNICODE)
SENTENCE_RE = re.compile(r'(?<=[.!?])(?:["\'”’)]*)\s+')
HEADING_RE = re.compile(r"^(?:(#{1,6})\s+(.+)|(={2,6})\s*(.+?)\s*\3)$")
EXCLUDED_HEADING_RE = re.compile(
    r"^(references?|bibliography|external links?|further reading|notes?|citations?|sources?)$",
    re.IGNORECASE,
)
STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "for",
    "from", "had", "has", "have", "he", "her", "his", "in", "is", "it", "its",
    "of", "on", "or", "that", "the", "their", "they", "this", "to", "was", "were",
    "which", "with", "would", "also", "can", "may", "such", "than", "into", "not",
}


@dataclass(frozen=True)
class Sentence:
    index: int
    section: int
    heading: str
    text: str


@dataclass(frozen=True)
class ExtractionResult:
    text: str
    source_words: int
    extracted_words: int
    section_count: int
    covered_sections: int

    @property
    def coverage(self) -> float:
        return self.covered_sections / self.section_count if self.section_count else 1.0


def _tokens(text: str) -> list[str]:
    return [token.casefold() for token in TOKEN_RE.findall(text) if len(token) > 1 and token.casefold() not in STOP_WORDS]


def _cosine(left: Counter[str], right: Counter[str]) -> float:
    if not left or not right:
        return 0.0
    common = left.keys() & right.keys()
    numerator = sum(left[key] * right[key] for key in common)
    left_norm = math.sqrt(sum(value * value for value in left.values()))
    right_norm = math.sqrt(sum(value * value for value in right.values()))
    return numerator / (left_norm * right_norm) if left_norm and right_norm else 0.0


class ExtractiveCompressor:
    @staticmethod
    def _sentences(text: str) -> list[Sentence]:
        blocks = [block.strip() for block in re.split(r"\n\s*\n", text) if block.strip()]
        sentences: list[Sentence] = []
        heading = "Introduction"
        section = 0
        section_ids = {heading.casefold(): section}
        excluded_level: int | None = None
        for block in blocks:
            match = HEADING_RE.match(block)
            if match:
                marker = match.group(1) or match.group(3)
                level = len(marker)
                title = (match.group(2) or match.group(4)).strip()
                if EXCLUDED_HEADING_RE.match(title):
                    excluded_level = level
                    continue
                if excluded_level is not None:
                    if level > excluded_level:
                        continue
                    excluded_level = None
                key = title.casefold()
                if key not in section_ids:
                    section_ids[key] = len(section_ids)
                section = section_ids[key]
                heading = title
                continue
            if excluded_level is not None:
                continue
            for part in SENTENCE_RE.split(block):
                value = re.sub(r"\s+", " ", part).strip()
                if len(_tokens(value)) < 5:
                    continue
                sentences.append(Sentence(len(sentences), section, heading, value))
        return sentences

    @classmethod
    def compress(cls, text: str, max_characters: int) -> ExtractionResult:
        sentences = cls._sentences(text)
        source_words = len(TOKEN_RE.findall(text))
        if not sentences:
            return ExtractionResult(text, source_words, source_words, 1, 1)

        document_frequency: Counter[str] = Counter()
        token_counts: list[Counter[str]] = []
        for sentence in sentences:
            counts = Counter(_tokens(sentence.text))
            token_counts.append(counts)
            document_frequency.update(counts.keys())
        total = len(sentences)
        vectors: list[Counter[str]] = []
        centroid: Counter[str] = Counter()
        for counts in token_counts:
            vector: Counter[str] = Counter()
            token_total = max(1, sum(counts.values()))
            for token, count in counts.items():
                vector[token] = (count / token_total) * (math.log((1 + total) / (1 + document_frequency[token])) + 1)
            vectors.append(vector)
            centroid.update(vector)

        relevance = [_cosine(vector, centroid) for vector in vectors]
        for index, sentence in enumerate(sentences):
            if sentence.section == 0 or sentence.index < 3:
                relevance[index] += 0.12
            if re.search(r"\b(conclusion|limitation|definition|defined|means|refers to)\b", sentence.text, re.I):
                relevance[index] += 0.08

        sections = sorted({sentence.section for sentence in sentences})
        best_by_section = {
            section: max(
                (index for index, sentence in enumerate(sentences) if sentence.section == section),
                key=lambda index: relevance[index],
            )
            for section in sections
        }
        selected: set[int] = set()
        covered: set[int] = set()
        used = 0

        def add(index: int) -> bool:
            nonlocal used
            heading_cost = len(sentences[index].heading) + 7 if not any(
                sentences[item].section == sentences[index].section for item in selected
            ) else 0
            cost = len(sentences[index].text) + heading_cost + 2
            if used + cost > max_characters:
                return False
            selected.add(index)
            covered.add(sentences[index].section)
            used += cost
            return True

        mandatory = sorted(best_by_section.values(), key=lambda index: relevance[index], reverse=True)
        for index in mandatory:
            add(index)

        candidates = set(
            sorted(
                set(range(len(sentences))) - selected,
                key=lambda index: relevance[index],
                reverse=True,
            )[:500]
        )
        redundancy = {
            index: max((_cosine(vectors[index], vectors[item]) for item in selected), default=0.0)
            for index in candidates
        }
        while candidates:
            best_index = -1
            best_score = float("-inf")
            for index in candidates:
                section_bonus = 0.04 if sentences[index].section not in covered else 0.0
                score = 0.74 * relevance[index] - 0.26 * redundancy[index] + section_bonus
                if score > best_score:
                    best_score, best_index = score, index
            if best_index < 0:
                break
            if not add(best_index):
                candidates.remove(best_index)
                redundancy.pop(best_index, None)
                continue
            candidates.remove(best_index)
            redundancy.pop(best_index, None)
            for index in candidates:
                redundancy[index] = max(
                    redundancy[index], _cosine(vectors[index], vectors[best_index])
                )

        ordered = sorted(selected)
        output: list[str] = []
        last_section: int | None = None
        for index in ordered:
            sentence = sentences[index]
            if sentence.section != last_section:
                output.append(f"## {sentence.heading}")
                last_section = sentence.section
            output.append(sentence.text)
        represented = len({sentences[index].section for index in selected})
        result = "\n\n".join(output)
        return ExtractionResult(
            result,
            source_words,
            len(TOKEN_RE.findall(result)),
            len(sections),
            represented,
        )
