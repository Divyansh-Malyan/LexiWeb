from math import ceil


def estimate_tokens(text: str) -> int:
    """Conservative tokenizer-free estimate suitable for context budgeting."""
    return ceil(len(text) / 3)


def source_character_budget(
    *, context_tokens: int, prompt_without_source: str, reserved_tokens: int, safety_tokens: int
) -> int:
    available = context_tokens - estimate_tokens(prompt_without_source) - reserved_tokens - safety_tokens
    return max(0, available * 3)
