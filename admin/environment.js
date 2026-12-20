const environments = Object.freeze({
    development: Object.freeze({
        name:"development", adminApi:"https://suoyz1vzm5.execute-api.us-east-2.amazonaws.com",
        clientId:"29v58m18rjk8v9m7de9rdcf7g9", fileBucket:"like-a-fish-foundry-stl-uploads",
        catalogBucket:"like-a-fish-foundry-product-cache", storagePrefix:"development",
        projectOrigin:"https://independent-store.dc7dcp7dd1m76.amplifyapp.com",
        testEmail:true, paymentRelease:true
    }),
    production: Object.freeze({
        name:"production", adminApi:"https://x50biutc3m.execute-api.us-east-2.amazonaws.com",
        clientId:"25i49tkj78t40mku94pgmgmv0b", fileBucket:"like-a-fish-foundry-prod-files-891377401503",
        catalogBucket:"like-a-fish-foundry-prod-catalog-891377401503", storagePrefix:"production",
        projectOrigin:"https://likeafishfoundry.com", testEmail:false, paymentRelease:false
    })
});
export function selectEnvironment(origin) {
    if(origin===environments.development.projectOrigin)return environments.development;
    if(["https://likeafishfoundry.com","https://www.likeafishfoundry.com","https://production-store.dc7dcp7dd1m76.amplifyapp.com"].includes(origin))return environments.production;
    throw Error("Unknown Foundry origin. Administration is disabled.");
}
export const config=selectEnvironment(window.location.origin);
export const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function signedS3(value,bucket,keys){
    if(typeof value!=="string")return null;
    try{
        const u=new URL(value);
        if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||!u.searchParams.has("X-Amz-Signature"))return null;
        if([bucket+".s3.us-east-2.amazonaws.com",bucket+".s3.amazonaws.com"].includes(u.hostname)&&keys.includes(u.pathname))return u.href;
        if(["s3.us-east-2.amazonaws.com","s3.amazonaws.com"].includes(u.hostname)&&keys.map(k=>"/"+bucket+k).includes(u.pathname))return u.href;
    }catch{}
    return null;
}
export function signedComponent(value,id,file,kind,legacy=false){
    if(!uuid.test(id)||!uuid.test(file)||!["model.stl","thumbnail.webp"].includes(kind))return null;
    const prefix="/"+config.storagePrefix+"/models/"+id+"/",keys=[prefix+file+"/"+kind];
    if(legacy&&config.name==="development")keys.push(prefix+kind);
    return signedS3(value,config.fileBucket,keys);
}
export function privateLink(value){
    const prefix=config.projectOrigin+"/project/#";
    if(typeof value==="string"&&value.startsWith(prefix)&&/^[a-f0-9]{64}$/.test(value.slice(prefix.length)))return value;
    throw Error("Unexpected project link.");
}
