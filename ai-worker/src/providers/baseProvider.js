/**
 * Abstract AI provider interface so Ollama can be swapped for any LLM backend.
 */
export class BaseAiProvider {
  constructor({ name, model }) {
    if (new.target === BaseAiProvider) {
      throw new Error('BaseAiProvider is abstract and cannot be instantiated directly');
    }
    this.name = name;
    this.model = model;
  }

  async healthCheck() {
    throw new Error(`${this.constructor.name}.healthCheck() must be implemented`);
  }

  /**
   * @param {string} prompt
   * @returns {Promise<string>}
   */
  async generateStructuredAnalysis(prompt) {
    throw new Error(`${this.constructor.name}.generateStructuredAnalysis() must be implemented`);
  }
}
