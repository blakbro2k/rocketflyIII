// Build a single native link with a decorative, always-visible navigation cue.
export function navigationLink(title, href, className = "nav-link") {
  const link = document.createElement("a");
  link.className = className;
  link.href = href;
  const label = document.createElement("span");
  label.className = "nav-label";
  label.textContent = title;
  const chevron = document.createElement("span");
  chevron.className = "nav-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "›";
  link.append(label, chevron);
  return link;
}
