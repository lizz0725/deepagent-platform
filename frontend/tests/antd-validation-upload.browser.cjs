async (page) => {
  page.setDefaultTimeout(15000)
  const errors = []
  const mutations = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      mutations.push({path, contentType:request.headers()['content-type'], body:request.postData()})
      await route.fulfill({json:{id:'created',version:1}})
      return
    }
    await route.fulfill({json:path === '/api/admin/providers' ? {items:[{id:'deepseek',name:'DeepSeek',base_url:'https://api.deepseek.test/v1'}]} : {items:[]}})
  })
  const origin = new URL(page.url()).origin
  const appPath = new URL(page.url()).pathname
  await page.addInitScript(() => { if (new URLSearchParams(location.search).has('antd-admin')) history.replaceState(null,'','/admin') })
  await page.goto(origin + appPath + '?antd-admin=1')
  await page.getByRole('menuitem',{name:'模型资源',exact:true}).click()
  await page.getByRole('button',{name:'添加模型',exact:true}).click()
  await page.getByRole('button',{name:'保存模型',exact:true}).click()
  await page.locator('.ant-form-item-explain-error').first().waitFor()
  if (mutations.length) throw new Error('Invalid model was submitted')
  await page.getByLabel('显示名称',{exact:true}).fill('校验测试模型')
  await page.getByLabel('模型 ID',{exact:true}).fill('test-model')
  await page.getByLabel('Base URL',{exact:true}).fill('https://api.example.test/v1')
  await page.getByLabel('API Key',{exact:true}).fill('test-key')
  await page.getByRole('button',{name:'保存模型',exact:true}).click()
  await page.getByRole('button',{name:'添加模型',exact:true}).waitFor()
  if (mutations.filter(item=>item.path==='/api/admin/models').length !== 1) throw new Error('Valid model not saved once')
  await page.getByRole('menuitem',{name:'Skills 能力包',exact:true}).click()
  const upload = page.locator('.ant-upload input[type=file]')
  await upload.setInputFiles({name:'sample-skill.zip',mimeType:'application/zip',buffer:Buffer.from('fixture zip bytes')})
  await page.getByText('Skill ZIP 已上传并校验',{exact:false}).waitFor()
  const request = mutations.find(item=>item.path==='/api/admin/skills/upload')
  if (!request?.contentType.startsWith('multipart/form-data; boundary=') || !request.body.includes('sample-skill.zip') || !request.body.includes('sample-skill')) throw new Error('Upload lost multipart file/name')
  await upload.setInputFiles({name:'wrong.txt',mimeType:'text/plain',buffer:Buffer.from('invalid')})
  await page.getByText(/仅支持.*ZIP|请选择.*ZIP|必须.*ZIP|只支持.*ZIP/).waitFor()
  if (mutations.filter(item=>item.path==='/api/admin/skills/upload').length!==1) throw new Error('Non-ZIP file was uploaded')
  if(errors.length) throw new Error(errors.join('\n'))
  await page.setViewportSize({width:1440,height:1000})
  await page.getByRole('menuitem',{name:'总览工作台',exact:true}).click()
  await page.screenshot({path:'/tmp/deepagent-antd-overview.png',fullPage:true})
  return {passed:true, invalidFormBlocked:true, validModelSaved:true, multipartUpload:true, nonZipBlocked:true}
}
