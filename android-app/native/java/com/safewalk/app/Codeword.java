package com.safewalk.app;

import java.text.Normalizer;
import java.util.List;

/** Codeword matching for live listening. Port of norm/lev (codeword-core.js) and codewordHit (voice-logic.js), including the
 *  anti-false-trigger rules: whole-word match inside a SHORT utterance, a confidence floor, fuzzy matching only for long single words. */
public class Codeword {
    public static String norm(String s) {
        if (s == null) return "";
        String n = Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(java.util.Locale.ROOT);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n.length(); ) {
            int cp = n.codePointAt(i); i += Character.charCount(cp);
            switch (Character.getType(cp)) {
                case Character.CONNECTOR_PUNCTUATION: case Character.DASH_PUNCTUATION: case Character.START_PUNCTUATION: case Character.END_PUNCTUATION:
                case Character.INITIAL_QUOTE_PUNCTUATION: case Character.FINAL_QUOTE_PUNCTUATION: case Character.OTHER_PUNCTUATION:
                case Character.MATH_SYMBOL: case Character.CURRENCY_SYMBOL: case Character.MODIFIER_SYMBOL: case Character.OTHER_SYMBOL: break;   // dropped
                default: b.appendCodePoint(cp);
            }
        }
        return b.toString().trim().replaceAll("\\s+", " ");
    }
    public static int lev(String a, String b) {
        int m = a.length(), n = b.length(); if (m == 0) return n; if (n == 0) return m;
        int[] prev = new int[n + 1], cur = new int[n + 1]; for (int j = 0; j <= n; j++) prev[j] = j;
        for (int i = 1; i <= m; i++) { cur[0] = i; for (int j = 1; j <= n; j++) cur[j] = Math.min(Math.min(prev[j] + 1, cur[j - 1] + 1), prev[j - 1] + (a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1)); int[] t = prev; prev = cur; cur = t; }
        return prev[n];
    }
    private static String tight(String s) { return s.replace(" ", ""); }
    public static class Heard { public final String transcript; public final float confidence; public Heard(String t, float c) { transcript = t; confidence = c; } }

    /** results = the alternatives of ONE final recognition result. confidence 0 or negative means "unknown", not "low". */
    public static boolean hit(List<Heard> results, String phrase, List<String> variants, boolean fuzzy) {
        java.util.ArrayList<String> known = new java.util.ArrayList<>(); known.add(norm(phrase)); if (variants != null) for (String v : variants) known.add(norm(v));
        for (Heard r : results) {
            if (r.confidence > 0 && r.confidence < .45f) continue;
            String h = norm(r.transcript); if (h.isEmpty()) continue; String[] words = h.split(" ");
            for (String k : known) {
                if (k.isEmpty()) continue; int kw = k.split(" ").length;
                if (words.length > kw + 3) continue;
                if (h.equals(k) || tight(h).equals(tight(k)) || (" " + h + " ").contains(" " + k + " ")) return true;
                if (fuzzy && kw == 1 && tight(k).length() >= 8 && words.length <= 2 && lev(tight(h), tight(k)) <= 1) return true;
            }
        }
        return false;
    }
}
