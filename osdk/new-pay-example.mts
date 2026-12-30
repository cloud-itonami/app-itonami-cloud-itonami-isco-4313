import {exampleFixed} from "./fixed-example.mts";
import type {PayInput} from "./new-pay.mts";

export function payExample(hourly=false):PayInput{
  const {terms,sheet,register}=exampleFixed();
  if(hourly){
    terms.basis="hourly";terms.rule="hourly-1";terms.base="1500";
    terms.rates.absence=null;terms.rates.paid="1500";
    sheet.days[19].segments=[];sheet.days[19].paid=480;
  }
  return {terms,sheet,plan:{office:terms.office,contract:terms.contract,payDate:terms.payDate,rule:terms.rule,
    revision:"example-revision",register:hourly?[]:register,route:"bank",
    deductions:{"所得税":"6000","健康保険料":"14000","介護保険料":"2500","厚生年金保険料":"25620","雇用保険料":"1680","住民税":"8200"}}};
}
export const sampleChart={wages:"給料手当",incomeTax:"預り金所得税",socialInsurance:"預り金社会保険",
  employmentInsurance:"預り金雇用保険",residentTax:"預り金住民税",payable:"未払給与"};
