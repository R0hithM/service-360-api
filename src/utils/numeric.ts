/** TypeORM numeric/decimal <-> number (pg returns NUMERIC as string). */
export const numericTransformer = {
  to: (value: number | null | undefined): number | null | undefined => value,
  from: (value: string | number | null): number | null => {
    if (value === null || value === undefined) {
      return null;
    }
    return Number(value);
  },
};

export const requiredNumericTransformer = {
  to: (value: number): number => value,
  from: (value: string | number): number => Number(value),
};
