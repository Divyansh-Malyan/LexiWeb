from app.services.extractive import ExtractiveCompressor


def test_extraction_preserves_section_coverage_and_source_order() -> None:
    text = """# Artificial intelligence

Artificial intelligence is the field of building machines that perform tasks associated with human intelligence. It includes learning, reasoning, perception, and language.

## Methods

Machine learning systems identify patterns in data. Symbolic systems instead use explicit rules and representations.

## Limitations

Current systems can produce unsupported answers, and benchmark performance does not prove general intelligence.

## References

This reference entry should not appear in the compressed source material.
"""
    result = ExtractiveCompressor.compress(text, 900)
    assert result.coverage == 1.0
    assert "Artificial intelligence" in result.text
    assert "unsupported answers" in result.text
    assert "reference entry" not in result.text
    assert result.text.index("Artificial intelligence") < result.text.index("Limitations")


def test_extraction_is_bounded_and_removes_redundancy() -> None:
    repeated = "The system learns useful patterns from examples while preserving uncertainty in its estimates."
    text = "# Topic\n\n" + "\n\n".join(repeated for _ in range(80))
    result = ExtractiveCompressor.compress(text, 500)
    assert len(result.text) <= 520
    assert result.extracted_words < result.source_words
