/**
 * Ingredients — where Rule 4 becomes a screen.
 *
 * "Three unit systems exist and are never conflated." They are the single most
 * common source of silently wrong answers, so the form does not present one
 * "unit" box. It presents three labelled groups with the question each answers:
 *
 *   How recipes measure it   150 **g** of chicken in a recipe
 *   How you count it         4.5 **kg** on the shelf
 *   How you buy it           a 1 **kg** pack
 *
 * Collapsing those into one field is exactly the conflation the engine is built
 * to avoid, and a form that invites it would undo the type-level separation in
 * `types.ts` at the point of entry.
 */

import { useState, type ReactNode } from 'react';

import { supabaseDb } from '../../data/client';
import {
  ingredientRepository,
  stockRepository,
  supplierRepository,
} from '../../data/repositories';
import { ChoiceField, Field } from '../../ui/Field';
import { RecordForm, RecordScreen } from '../../ui/RecordScreen';
import { referenceRefusal } from '../../ui/bulkDelete';
import { initials } from '../../ui/initials';
import { SourceNotice } from '../../ui/SourceNotice';
import { onHandNote, stockWrite } from '../../ui/stockView';
import { sourceState, type DataSource } from '../../ui/sourceState';
import { useAsync } from '../../ui/useAsync';
import {
  byName,
  formatMoney,
  moneyValue,
  parsePack,
  parseMoney,
  parseQuantity,
  parseText,
  requireText,
  notAUnitError,
  textValue,
} from '../../ui/form';
import { useKitchen } from '../../auth/kitchenState';
import type {
  Ingredient,
  IngredientId,
  KitchenId,
  PurchaseUnit,
  RecipeUnit,
  StockUnit,
  SupplierId,
} from '../../engine/types';

/** Mass and volume convert on their own; anything else needs the owner's factor. */
const DIMENSIONAL = new Set(['g', 'kg', 'ml', 'l', 'cl']);

const needsFactor = (recipeUnit: string, stockUnit: string): boolean => {
  const a = recipeUnit.trim().toLowerCase();
  const b = stockUnit.trim().toLowerCase();
  if (a === '' || b === '' || a === b) return false;
  return !(DIMENSIONAL.has(a) && DIMENSIONAL.has(b));
};

export function Ingredients(): ReactNode {
  const db = supabaseDb();
  const repo = ingredientRepository(db);
  // Read once for the list so the on-hand figure is scannable down the column —
  // a stock-take means walking the shelves, not opening forty records.
  const stock = useAsync(() => stockRepository(db).list(), []);

  const sources: readonly DataSource[] = [
    {
      what: 'what you have on hand',
      why: 'without it this list cannot tell an uncounted shelf from an empty one',
      state: stock.state,
      reload: stock.reload,
    },
  ];
  const stockState = sourceState(sources);

  const onHandFor = (id: IngredientId) =>
    stock.state.status === 'ready'
      ? stock.state.data.find((s) => s.ingredientId === id)
      : undefined;

  return (
    <RecordScreen<Ingredient>
      title="Ingredients"
      /* Library draws the title and names the view. See `inShell`. */
      inShell
      why="everything bought, priced and consumed is one of them"
      /* The SECOND read. It is its own notice because its failure costs
         something different: the on-hand column, which used to render a broken
         read as "not counted". Under the heading, above the list — beside the
         column it is about rather than ahead of the screen it belongs to. */
      notice={<SourceNotice state={stockState} />}
      addLabel="Add an ingredient"
      emptyDescription="Each ingredient carries three units: how a recipe measures it, how you count it on hand, and how you buy it."
      load={async () => (await repo.list()).sort(byName((i) => i.name))}
      keyOf={(i) => i.id}
      searchText={(i) => [i.name, i.category ?? ''].join(' ')}
      sheetTitle={(i) => i.name}
      bulk={{
        remove: (i) => repo.remove(i.id),
        nameOf: (i) => i.name,
        refusal: referenceRefusal('still used in a recipe — remove from the recipe first, then delete'),
        noun: ['ingredient', 'ingredients'],
      }}
      renderRow={(i) => (
        <span className="record-row">
          <span className="thumb" aria-hidden="true">
            {initials(i.name)}
          </span>
          <span className="record-body">
          <strong>{i.name}</strong>
          <span className="muted num">
            {[
              i.recipeUnit === null ? null : `recipe ${i.recipeUnit}`,
              `stock ${i.stockUnit}`,
              i.pack === null
                ? 'no pack size'
                : `${i.pack.size} ${i.pack.unit} pack${i.pack.assumed ? ' (assumed)' : ''}`,
              formatMoney(i.pricePerPack, 'unpriced'),
              /*
               * Rule 8 on the list too: not counted reads differently from
               * none — and differently AGAIN from not loaded, which is the
               * state this used to render as "not counted". The three live in
               * one exhaustive function so they cannot collapse back together.
               */
              onHandNote(stockState, onHandFor(i.id)?.onHand),
            ]
              .filter((x) => x !== null)
              .join(' · ')}
          </span>
          </span>
        </span>
      )}
      renderForm={(ingredient, done) => (
        <IngredientForm ingredient={ingredient} done={done} />
      )}
    />
  );
}

/**
 * Exported for the invoice scanner, which opens THIS form — not a second one —
 * when a receipt line names something he has not added yet. One form is what
 * keeps Rule 4's three units asked the same way wherever an ingredient is born.
 *
 * `prefill` only seeds a NEW ingredient's name and supplier, from what the
 * receipt said. Units and price are left for him: a receipt's "2L" is not
 * evidence of how he COUNTS it.
 *
 * `packHint` is the one exception, and it is an offer, not a prefill: when the
 * receipt line prints a single plain size ("RASPBERRIES 125G", found by
 * `packFromLine`, never the model), a button fills the pack fields with it. The
 * boxes stay empty until he taps — it is the size of the pack he bought, printed
 * on the receipt, but it is still his to accept.
 */
export function IngredientForm({
  ingredient,
  done,
  prefill,
  packHint = null,
  onSavedName,
}: {
  ingredient: Ingredient | null;
  done: (said?: string) => void;
  prefill?: { readonly name: string; readonly supplierId: SupplierId | null };
  /** A pack size printed on the receipt line, offered as a button. */
  packHint?: { readonly size: number; readonly unit: string; readonly said: string } | null;
  /** Told the name a NEW ingredient was saved under, once the write succeeded. */
  onSavedName?: (name: string) => void;
}): ReactNode {
  const { state } = useKitchen();
  const db = supabaseDb();
  const repo = ingredientRepository(db);
  const suppliers = useAsync(() => supplierRepository(db).list(), []);

  const [name, setName] = useState(textValue(ingredient?.name ?? prefill?.name ?? null));
  const [category, setCategory] = useState(textValue(ingredient?.category ?? null));

  const [recipeUnit, setRecipeUnit] = useState(textValue(ingredient?.recipeUnit ?? null));
  const [stockUnit, setStockUnit] = useState(textValue(ingredient?.stockUnit ?? null));
  const [factor, setFactor] = useState(
    ingredient?.recipeUnitsPerStockUnit === null || ingredient === null
      ? ''
      : String(ingredient.recipeUnitsPerStockUnit),
  );

  const [packSize, setPackSize] = useState(
    ingredient?.pack === null || ingredient === undefined || ingredient === null
      ? ''
      : String(ingredient.pack.size),
  );
  const [packUnit, setPackUnit] = useState(textValue(ingredient?.pack?.unit ?? null));
  // Defaults to assumed on a new ingredient: nothing is confirmed until he says so.
  const [packAssumed, setPackAssumed] = useState(ingredient?.pack?.assumed ?? true);

  const [supplierId, setSupplierId] = useState<string>(
    ingredient?.supplierId ?? prefill?.supplierId ?? '',
  );
  const [price, setPrice] = useState(moneyValue(ingredient?.pricePerPack ?? null));
  const [allergens, setAllergens] = useState((ingredient?.allergens ?? []).join(', '));

  // On-hand stock. Loaded separately because it lives in its own table — one row
  // per ingredient, or NO row when he has not counted it.
  const stock = useAsync(() => stockRepository(db).list(), []);
  const existingStock =
    stock.state.status === 'ready'
      ? stock.state.data.find((s) => s.ingredientId === ingredient?.id)
      : undefined;

  /*
   * The form's two reads. The stock one is declared because its failure reads
   * as a blank On hand field — the same lie the list column told, one record
   * deep, and this one invites him to type over a count he already took. What
   * stops that figure replacing a real row is `existingStock !== undefined` in
   * the save path below, which protects it by accident rather than by design.
   */
  const sources: readonly DataSource[] = [
    {
      what: 'your suppliers',
      why: 'the supplier is chosen from them',
      state: suppliers.state,
      reload: suppliers.reload,
    },
    {
      what: 'what you have on hand',
      why: 'without it the On hand field shows blank, which is not the same as nothing on the shelf',
      state: stock.state,
      reload: stock.reload,
    },
  ];

  const [onHand, setOnHand] = useState<string | null>(null);
  // `null` means "not edited yet", so the field shows what is stored until he
  // touches it. Distinct from '' which is him deliberately clearing it.
  const onHandValue =
    onHand ?? (existingStock === undefined ? '' : String(existingStock.onHand.value));
  const onHandParse = parseQuantity(onHandValue);

  const [nameError, setNameError] = useState<string | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);
  const [recipeUnitError, setRecipeUnitError] = useState<string | null>(null);
  const [packUnitError, setPackUnitError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const priceParse = parseMoney(price);
  const packParse = parsePack(packSize, packUnit);
  const factorRequired = needsFactor(recipeUnit, stockUnit);

  const kitchenId =
    state.status === 'ready' ? (state.membership.kitchenId as KitchenId) : ('' as KitchenId);

  const save = async (): Promise<void> => {
    const n = requireText(name, 'Name');
    const s = requireText(stockUnit, 'Stock unit') ?? notAUnitError(stockUnit);
    const ru = notAUnitError(recipeUnit);
    const pu = notAUnitError(packUnit);
    setNameError(n);
    setStockError(s);
    setRecipeUnitError(ru);
    setPackUnitError(pu);
    if (ru !== null || pu !== null) return;
    // A half-filled pack BLOCKS the save. It used to be discarded: the value was
    // read and the error beside it thrown away, so the pack silently became null
    // while the figure stayed on screen looking saved.
    if (n !== null || s !== null || priceParse.error !== null || packParse.kind === 'error') {
      return;
    }

    setSaving(true);
    setError(null);
    const value: Ingredient = {
      id: ingredient?.id ?? ('' as IngredientId),
      kitchenId,
      name: parseText(name) ?? '',
      category: parseText(category),
      stockUnit: (parseText(stockUnit) ?? '') as StockUnit,
      recipeUnit: parseText(recipeUnit) as RecipeUnit | null,
      // Blank stays null. `units.ts` then REFUSES a non-dimensional conversion
      // rather than assuming a factor of 1 — which is the whole point.
      recipeUnitsPerStockUnit: factor.trim() === '' ? null : Number(factor),
      // A pack needs both a size and a unit. Half of one is not a pack — and by
      // here a half-filled one has already been refused above, so `none` really
      // is the owner saying he does not know the pack.
      pack:
        packParse.kind === 'pack'
          ? {
              size: packParse.size,
              unit: packParse.unit as PurchaseUnit,
              assumed: packAssumed,
            }
          : null,
      supplierId: supplierId === '' ? null : (supplierId as SupplierId),
      // The product code belongs to the supplier it was learned from: kept while
      // the supplier is unchanged, dropped if he moves the ingredient to another.
      supplierCode:
        ingredient !== undefined && ingredient !== null && (ingredient.supplierId ?? '') === supplierId
          ? ingredient.supplierCode
          : null,
      pricePerPack: priceParse.cents,
      previousPrice: ingredient?.previousPrice ?? null,
      priceChecked: ingredient?.priceChecked ?? null,
      allergens: allergens
        .split(',')
        .map((a) => a.trim())
        .filter((a) => a !== ''),
    };

    try {
      const saved =
        ingredient === null ? await repo.create(value) : await repo.update(ingredient.id, value);

      // The stock row is a SECOND write, to a different table, and deliberately
      // not made atomic with the first: they are independent rows, a stock
      // failure cannot corrupt an ingredient definition, and the id does not
      // exist until the create returns.
      const id = saved?.id ?? ingredient?.id;
      if (id !== undefined && id !== '') {
        const stockRepo = stockRepository(db);

        /*
         * RULE 8 in both directions, and the read's state as the third operand.
         *
         * Blank means "not counted" — the ABSENCE of a row, not a zero; writing
         * 0 would make the shopping list behave identically while recording
         * something he never said. But blank ALSO means "the stock read failed
         * and this field never knew", and that must not clear a stock-take he
         * never touched. `stockWrite` is what tells the two apart; it used to
         * be `existingStock !== undefined`, which could not.
         */
        const write = stockWrite(sourceState(sources), existingStock?.onHand, onHandParse.value);

        if (write.kind === 'clear') {
          await stockRepo.clearOnHand(id);
        } else if (write.kind === 'set') {
          await stockRepo.setOnHand(
            kitchenId,
            id,
            write.value,
            (parseText(stockUnit) ?? '') as StockUnit,
          );
        }
      }

      if (ingredient === null && saved !== null) onSavedName?.(saved.name);
      done('Saved');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save.');
      setSaving(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (ingredient === null) return;
    setSaving(true);
    try {
      await repo.remove(ingredient.id);
      done('Deleted');
    } catch (cause) {
      // `recipe_ingredients.ingredient_id` is `on delete restrict`, so the
      // database REFUSES this rather than silently orphaning a recipe line.
      setError(
        cause instanceof Error && cause.message.includes('violates foreign key')
          ? 'A recipe uses this ingredient, so it cannot be deleted. Remove it from the recipe first.'
          : cause instanceof Error
            ? cause.message
            : 'Could not delete.',
      );
      setSaving(false);
    }
  };

  const supplierOptions = [
    { value: '', label: 'No supplier' },
    ...(suppliers.state.status === 'ready'
      ? suppliers.state.data.map((s) => ({ value: s.id as string, label: s.name }))
      : []),
  ];

  return (
    <RecordForm
      saving={saving}
      error={error}
      onSave={() => void save()}
      onCancel={done}
      onDelete={ingredient === null ? undefined : () => void remove()}
      deleteWarningText="Delete this ingredient? If a recipe uses it, the database will refuse and you will need to remove it from the recipe first."
    >
      {/* Inline, no title: `RecordScreen` has already put the heading on. */}
      <SourceNotice state={sourceState(sources)} />

      <Field label="Name" value={name} onChange={setName} required error={nameError} />
      <Field label="Category" value={category} onChange={setCategory} />

      {/* Rule 4 — three groups, three questions, never one "unit" box. */}
      <fieldset className="units">
        <legend>How recipes measure it</legend>
        <Field
          label="Recipe unit"
          value={recipeUnit}
          onChange={setRecipeUnit}
          error={recipeUnitError}
          hint="What a recipe line says: g, ml, each."
        />
      </fieldset>

      <fieldset className="units">
        <legend>How you count it</legend>
        <Field
          label="Stock unit"
          value={stockUnit}
          onChange={setStockUnit}
          required
          error={stockError}
          hint="What you count on the shelf: kg, L, each, jar."
        />
        {factorRequired && (
          <Field
            label={`How many ${recipeUnit} in one ${stockUnit}`}
            value={factor}
            onChange={setFactor}
            inputMode="decimal"
            numeric
            hint={`${recipeUnit} and ${stockUnit} do not convert on their own — g to kg does, "each" to kg does not. Leave blank and quantities using this ingredient stay unresolved rather than being guessed.`}
          />
        )}

        {/* THE MIDDLE TERM of required − stock − purchased. Without a figure here
            the shopping list orders the full amount every time, including what is
            already on the shelf. */}
        <Field
          label={stockUnit.trim() === '' ? 'On hand' : `On hand (${stockUnit.trim()})`}
          value={onHandValue}
          onChange={setOnHand}
          inputMode="decimal"
          numeric
          error={onHandParse.error}
          hint="What is on the shelf right now. Leave blank if you have not counted it — blank is not zero, and the shopping list treats the two differently. Enter 0 to say you counted and there is none."
        />

        {/* Rule 4, caught at the point it would otherwise go wrong silently. The
            stored figure keeps the unit it was counted in; rewriting it here
            would turn 2 kg into 2 g without anyone touching the number. */}
        {existingStock !== undefined &&
          stockUnit.trim() !== '' &&
          existingStock.onHand.unit !== stockUnit.trim() && (
            <p className="unresolved">
              The figure on hand was counted in {existingStock.onHand.unit}, not{' '}
              {stockUnit.trim()}. It is left as counted rather than being reinterpreted — recount
              it in {stockUnit.trim()} and save to correct it.
            </p>
          )}

        {existingStock !== undefined && (
          <p className="hint muted">
            Last counted {existingStock.countedAt.slice(0, 10)}.
          </p>
        )}
      </fieldset>

      <fieldset className="units">
        <legend>How you buy it</legend>
        <Field
          label="Pack size"
          value={packSize}
          onChange={setPackSize}
          inputMode="decimal"
          numeric
          hint="How much is in one pack. 2.5 for a 2.5 kg bag."
          error={packParse.kind === 'error' ? packParse.sizeError : null}
        />
        <Field
          label="Pack unit"
          value={packUnit}
          onChange={setPackUnit}
          error={packParse.kind === 'error' ? packParse.unitError : packUnitError}
        />

        {packHint !== null && packSize.trim() === '' && packUnit.trim() === '' && (
          <p className="muted">
            The receipt says “{packHint.said}”.{' '}
            <button
              type="button"
              className="sm"
              onClick={() => {
                setPackSize(String(packHint.size));
                setPackUnit(packHint.unit);
                setPackAssumed(false);
              }}
            >
              Use {packHint.size} {packHint.unit}
            </button>
          </p>
        )}

        {/* Shown until confirmed. An assumed pack size trusted silently is a
            wrong shopping quantity. */}
        {packAssumed ? (
          <div className="unresolved-row">
            <p className="unresolved">Assumed — not confirmed against a real pack</p>
            <button type="button" onClick={() => setPackAssumed(false)}>
              I have checked this pack size
            </button>
          </div>
        ) : (
          <p className="muted">
            Confirmed.{' '}
            <button type="button" className="link" onClick={() => setPackAssumed(true)}>
              Mark as assumed again
            </button>
          </p>
        )}
      </fieldset>

      <ChoiceField
        label="Supplier"
        value={supplierId}
        options={supplierOptions}
        onChange={setSupplierId}
      />
      <Field
        label="Price per pack"
        value={price}
        onChange={setPrice}
        inputMode="decimal"
        numeric
        error={priceParse.error}
        hint="Leave blank if you have not priced it. Blank is not zero — an unpriced ingredient makes the whole food cost blank rather than wrong."
      />
      <Field
        label="Allergens"
        value={allergens}
        onChange={setAllergens}
        hint="Comma separated, in your own words. Nothing is assumed about what counts as an allergen."
      />
    </RecordForm>
  );
}
