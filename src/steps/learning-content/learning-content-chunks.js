const LCMS_CHUNK_SIZE = 2000;

export async function* getLearningContentChunks(learningContentStream, chunkSize = LCMS_CHUNK_SIZE) {
  let values;
  let currentType;

  for await (const { type, value } of learningContentStream) {
    if (values !== undefined && values.length < chunkSize && type === currentType) {
      values.push(value);
      continue;
    }

    if (values !== undefined) {
      yield {
        type: currentType,
        values,
      };
    }

    currentType = type;
    values = [value];
  }

  if (values !== undefined && values.length > 0) {
    yield {
      type: currentType,
      values,
    };
  }
}
