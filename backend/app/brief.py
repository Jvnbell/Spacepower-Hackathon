"""Operator brief: deterministic by default, optional LLM narrative grounded in computed facts."""
import json
import os

import httpx

SYSTEM_PROMPT = (
    "You are a space weather watch officer writing a brief for a US Space Force operations floor. "
    "Use ONLY the facts in the JSON provided. Do not invent numbers, events or assets. "
    "Start with BLUF, then one line per mission area at WATCH or above with impact and recommended action. "
    "Cite the input name for every number you use. Keep it under 180 words."
)
MAX_TOKENS = 400  # bounds generation time on CPU-only hosts


def template_brief(a: dict, outlook: dict | None = None) -> str:
    env, sc = a["env"], a["scales"]
    lines = [f"BLUF: Overall {a['overall']['level']}. G{sc['G']}"
             + (f" / R{sc['R']}" if sc["R"] is not None else "")
             + (f" / S{sc['S']}" if sc["S"] is not None else "")
             + f" at {env['time'][:16]}Z (Kp {env['kp']:.1f})."]
    active = [m for m in a["missions"] if m["severity"] >= 1]
    for m in active:
        lines.append(f"- {m['mission']} [{m['level']}]: {m['impact']} ACTION: {m['action']}")
    if not active:
        lines.append("- All mission areas nominal. No action required.")
    if outlook and outlook.get("peak_kp") is not None:
        lines.append(f"OUTLOOK: forecast peak Kp {outlook['peak_kp']:.2f} at {outlook['peak_time'][:16]}Z "
                     f"({outlook['lead_hours']:+.0f} h).")
    lines.append(f"Sources: {env['source']}; NOAA Space Weather Scales; NRLMSIS 2.1.")
    return "\n".join(lines)


def llm_configured() -> bool:
    return bool(os.environ.get("LLM_BASE_URL"))


def llm_facts(a: dict, outlook: dict | None = None) -> dict:
    """Only what the brief needs: mission lines at WATCH or above, inputs without source strings."""
    return {
        "env": a["env"], "scales": a["scales"], "overall": a["overall"], "outlook": outlook,
        "missions": [
            {"mission": m["mission"], "level": m["level"], "impact": m["impact"], "action": m["action"],
             "inputs": [{k: i[k] for k in ("name", "value", "unit")} for i in m["inputs"]]}
            for m in a["missions"] if m["severity"] >= 1
        ] or "none at WATCH or above; all mission areas nominal",
    }


def chat_completion(messages: list[dict], max_tokens: int) -> dict:
    """One call to the configured OpenAI-compatible endpoint; raises httpx.HTTPError, KeyError or ValueError."""
    r = httpx.post(
        os.environ["LLM_BASE_URL"].rstrip("/") + "/chat/completions",
        headers={"Authorization": f"Bearer {os.environ.get('LLM_API_KEY', 'none')}"},
        json={"model": os.environ.get("LLM_MODEL", "llama3.2:3b"), "temperature": 0.1,
              "max_tokens": max_tokens, "messages": messages},
        timeout=float(os.environ.get("LLM_TIMEOUT_S", "180")),
    )
    r.raise_for_status()
    return r.json()["choices"][0]


def llm_brief(a: dict, outlook: dict | None = None) -> dict:
    fallback = template_brief(a, outlook)
    if not llm_configured():
        return {"text": fallback, "generator": "rules engine"}
    facts = llm_facts(a, outlook)
    try:
        choice = chat_completion([{"role": "system", "content": SYSTEM_PROMPT},
                                  {"role": "user", "content": json.dumps(facts, default=str)}], MAX_TOKENS)
        text = choice["message"]["content"]
        if choice.get("finish_reason") == "length" and "\n" in text:
            text = text.rsplit("\n", 1)[0].rstrip() + "\n[Brief cut at the length limit; see the mission board for the remaining lines.]"
        return {"text": text, "generator": os.environ.get("LLM_MODEL", "llm")}
    except (httpx.HTTPError, KeyError, ValueError):
        return {"text": fallback, "generator": "rules engine (LLM unavailable)"}
