export function constrainSummaryPercent(
  containerWidth: number,
  containerRight: number,
  pointerX: number,
  minimumArticle = 360,
  minimumSummary = 300
): number {
  if (containerWidth <= 0) return 40;
  const articleMinimum = Math.min(minimumArticle, containerWidth * 0.48);
  const summaryMinimum = Math.min(minimumSummary, containerWidth * 0.42);
  const summaryWidth = Math.min(
    containerWidth - articleMinimum,
    Math.max(summaryMinimum, containerRight - pointerX)
  );
  return (summaryWidth / containerWidth) * 100;
}
