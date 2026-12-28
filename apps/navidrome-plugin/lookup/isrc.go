package lookup

import (
	"strings"
	"unicode"
)

// NormalizeISRC uppercases an ISRC, strips dashes and spaces, and returns it
// only when the result is 12 letters or digits.
func NormalizeISRC(value string) string {
	var b strings.Builder
	b.Grow(12)
	for _, r := range value {
		if r == '-' || unicode.IsSpace(r) {
			continue
		}
		b.WriteRune(unicode.ToUpper(r))
	}
	normalized := b.String()
	if len(normalized) != 12 {
		return ""
	}
	for _, r := range normalized {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			return ""
		}
	}
	return normalized
}

// ISRCFromTags reads the first usable ISRC from Navidrome track tags.
func ISRCFromTags(tags map[string][]string) string {
	if tags == nil {
		return ""
	}
	for _, key := range []string{"isrc", "ISRC", "Isrc"} {
		for _, value := range tags[key] {
			if isrc := NormalizeISRC(value); isrc != "" {
				return isrc
			}
		}
	}
	for key, values := range tags {
		if !strings.EqualFold(key, "isrc") {
			continue
		}
		for _, value := range values {
			if isrc := NormalizeISRC(value); isrc != "" {
				return isrc
			}
		}
	}
	return ""
}
